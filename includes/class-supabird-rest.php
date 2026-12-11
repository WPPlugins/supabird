<?php
/**
 * The plugin's own REST routes: a narrow proxy between the composer in wp-admin and the SupaBird API.
 *
 * The browser never sees the API key. It calls these routes (cookie + nonce, capability checked) and
 * the server adds the key and forwards the call with wp_remote_request().
 *
 * @package Supabird
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * REST routes.
 */
class Supabird_Rest {

	const NAMESPACE_ID = 'supabird/v1';
	const MAX_FILES    = 20;
	const MAX_BYTES    = 20971520; // 20 MB per file.
	const MAX_BODY     = 262144;   // 256 KB of JSON.

	/**
	 * Hooks the routes.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register' ) );
	}

	/**
	 * Registers the routes.
	 */
	public static function register() {
		register_rest_route(
			self::NAMESPACE_ID,
			'/call',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'call' ),
				'permission_callback' => array( __CLASS__, 'can_use' ),
				'args'                => array(
					'method' => array(
						'required'          => true,
						'type'              => 'string',
						'enum'              => array( 'GET', 'POST', 'DELETE' ),
						'sanitize_callback' => 'sanitize_text_field',
					),
					'path'   => array(
						'required'          => true,
						'type'              => 'string',
						'sanitize_callback' => 'sanitize_text_field',
					),
					'body'   => array(
						'type'    => array( 'string', 'null' ),
						'default' => null,
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE_ID,
			'/upload',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'upload' ),
				'permission_callback' => array( __CLASS__, 'can_use' ),
			)
		);
	}

	/**
	 * Who may use the proxy: users with the SupaBird capability. The REST cookie nonce is checked by WordPress itself.
	 *
	 * @return bool
	 */
	public static function can_use() {
		return current_user_can( supabird_capability() );
	}

	/**
	 * Wraps SupaBird's answer. The HTTP status of this response is always 200 when SupaBird answered;
	 * the real status travels in the body so the browser can tell SupaBird's errors from WordPress's.
	 *
	 * @param array $res Answer from Supabird_Api.
	 * @return WP_REST_Response
	 */
	private static function envelope( $res ) {
		return new WP_REST_Response(
			array(
				'status'      => $res['status'],
				'retry_after' => $res['retry_after'],
				'body'        => $res['body'],
			)
		);
	}

	/**
	 * Forwards one allowed API call.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public static function call( $request ) {
		$method = (string) $request->get_param( 'method' );
		$path   = (string) $request->get_param( 'path' );
		$body   = $request->get_param( 'body' );
		if ( ! Supabird_Api::is_allowed( $method, $path ) ) {
			return new WP_Error( 'supabird_not_allowed', __( 'This call is not allowed.', 'supabird' ), array( 'status' => 400 ) );
		}
		if ( null !== $body ) {
			if ( ! is_string( $body ) || strlen( $body ) > self::MAX_BODY ) {
				return new WP_Error( 'supabird_bad_body', __( 'The request is too large.', 'supabird' ), array( 'status' => 400 ) );
			}
			$decoded = json_decode( $body );
			if ( null === $decoded && 'null' !== trim( $body ) ) {
				return new WP_Error( 'supabird_bad_body', __( 'The request is not valid JSON.', 'supabird' ), array( 'status' => 400 ) );
			}
			$body = wp_json_encode( $decoded );
		}
		return self::envelope( Supabird_Api::request( $method, $path, $body ) );
	}

	/**
	 * Sends image files to an upload SupaBird created.
	 *
	 * @param WP_REST_Request $request Request with `upload_url` and files `images[]`.
	 * @return WP_REST_Response|WP_Error
	 */
	public static function upload( $request ) {
		$upload_url = esc_url_raw( (string) $request->get_param( 'upload_url' ) );
		$params     = $request->get_file_params();
		$list       = array();
		if ( ! empty( $params['images'] ) && is_array( $params['images']['tmp_name'] ?? null ) ) {
			foreach ( $params['images']['tmp_name'] as $i => $tmp ) {
				$list[] = array(
					'tmp_name' => $tmp,
					'name'     => sanitize_file_name( (string) $params['images']['name'][ $i ] ),
					'size'     => (int) $params['images']['size'][ $i ],
					'error'    => (int) $params['images']['error'][ $i ],
				);
			}
		}
		if ( '' === $upload_url || ! $list || count( $list ) > self::MAX_FILES ) {
			return new WP_Error( 'supabird_bad_upload', __( 'Choose between 1 and 20 images.', 'supabird' ), array( 'status' => 400 ) );
		}
		$mimes = array(
			'jpg|jpeg|jpe' => 'image/jpeg',
			'png'          => 'image/png',
			'gif'          => 'image/gif',
			'webp'         => 'image/webp',
		);
		$files = array();
		foreach ( $list as $file ) {
			if ( UPLOAD_ERR_OK !== $file['error'] || $file['size'] > self::MAX_BYTES ) {
				return new WP_Error( 'supabird_bad_upload', __( 'One of the files could not be received or is too large.', 'supabird' ), array( 'status' => 400 ) );
			}
			$check = wp_check_filetype_and_ext( $file['tmp_name'], $file['name'], $mimes );
			if ( empty( $check['type'] ) ) {
				return new WP_Error( 'supabird_bad_upload', __( 'Only JPG, PNG, GIF and WebP images can be uploaded from WordPress.', 'supabird' ), array( 'status' => 400 ) );
			}
			$file['type'] = $check['type'];
			$files[]      = $file;
		}
		return self::envelope( Supabird_Api::upload( $upload_url, $files ) );
	}
}
