<?php
/**
 * Server-side client for the SupaBird REST API (https://api.supabird.io/v1).
 *
 * Every call to SupaBird is made here with wp_remote_request(). The API key is read from the
 * database on each call and is never sent to the browser.
 *
 * @package Supabird
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * SupaBird API client.
 */
class Supabird_Api {

	const BASE_URL   = 'https://api.supabird.io';
	const OPTION_KEY = 'supabird_api_key';
	const OPTION_ME  = 'supabird_account';

	/**
	 * API base URL. Filterable so that tests can point at a local mock; nothing else changes it.
	 *
	 * @return string
	 */
	public static function base_url() {
		$base = apply_filters( 'supabird_api_base', self::BASE_URL );
		return untrailingslashit( is_string( $base ) ? $base : self::BASE_URL );
	}

	/**
	 * The stored API key ('' when not connected).
	 *
	 * @return string
	 */
	public static function get_key() {
		$key = get_option( self::OPTION_KEY, '' );
		return is_string( $key ) ? $key : '';
	}

	/**
	 * Whether a key is stored.
	 *
	 * @return bool
	 */
	public static function is_connected() {
		return '' !== self::get_key();
	}

	/**
	 * Makes a key safe to store and send: letters, digits, dash and underscore only.
	 *
	 * @param string $key Raw input.
	 * @return string
	 */
	public static function clean_key( $key ) {
		return preg_replace( '/[^A-Za-z0-9_\-]/', '', trim( (string) $key ) );
	}

	/**
	 * Whether a request is one the plugin is allowed to forward to SupaBird.
	 * Only the endpoints the composer uses, nothing else on the API.
	 *
	 * @param string $method HTTP method.
	 * @param string $path   Path with optional query string, starting with /v1/.
	 * @return bool
	 */
	public static function is_allowed( $method, $path ) {
		$id    = '[A-Za-z0-9_\-]{1,100}';
		$query = '(\?[A-Za-z0-9_=&%.:+,\-]{0,300})?';
		$rules = array(
			'GET'    => array(
				'#^/v1/(me|social-sets|socials|posting-slots|drafts|saved-posts|posts/scheduled|posts/published)' . $query . '$#',
				'#^/v1/(posts|media|jobs)/' . $id . '$#',
			),
			'POST'   => array(
				'#^/v1/(posts|drafts|media)$#',
				'#^/v1/posts/' . $id . '/schedule$#',
			),
			'DELETE' => array(
				'#^/v1/posts/' . $id . '$#',
			),
		);
		if ( ! isset( $rules[ $method ] ) ) {
			return false;
		}
		foreach ( $rules[ $method ] as $pattern ) {
			if ( preg_match( $pattern, $path ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Calls the API.
	 *
	 * @param string      $method HTTP method.
	 * @param string      $path   Path with optional query, e.g. /v1/me.
	 * @param string|null $body   JSON string for the request body, or null.
	 * @param string|null $key    Key to use instead of the stored one (to test a key before saving it).
	 * @return array{status:int, body:string, retry_after:int}  status 0 means SupaBird could not be reached.
	 */
	public static function request( $method, $path, $body = null, $key = null ) {
		$key = null === $key ? self::get_key() : $key;
		if ( '' === $key ) {
			return array(
				'status'      => 401,
				'body'        => wp_json_encode(
					array(
						'error'   => 'missing_credentials',
						'message' => 'No API key.',
					)
				),
				'retry_after' => 0,
			);
		}
		$args = array(
			'method'      => $method,
			'timeout'     => 30,
			'redirection' => 0,
			'headers'     => array(
				'Authorization' => 'Bearer ' . $key,
				'Accept'        => 'application/json',
			),
		);
		if ( null !== $body ) {
			$args['headers']['Content-Type'] = 'application/json';
			$args['body']                    = $body;
		}
		return self::send( self::base_url() . $path, $args );
	}

	/**
	 * Sends images to an upload SupaBird created (POST /v1/media gives its upload_url).
	 * The key is only ever sent to the API's own host.
	 *
	 * @param string $upload_url The upload_url SupaBird returned.
	 * @param array  $files      List of array( 'tmp_name' => string, 'name' => string, 'type' => string ).
	 * @return array{status:int, body:string, retry_after:int}
	 */
	public static function upload( $upload_url, $files ) {
		$upload = wp_parse_url( $upload_url );
		$base   = wp_parse_url( self::base_url() );
		if (
			empty( $upload['host'] ) || empty( $base['host'] ) || empty( $upload['scheme'] )
			|| strtolower( $upload['host'] ) !== strtolower( $base['host'] )
			|| ( $upload['scheme'] ?? '' ) !== ( $base['scheme'] ?? '' )
			|| ( $upload['port'] ?? null ) !== ( $base['port'] ?? null )
			|| isset( $upload['user'] ) || isset( $upload['pass'] )
		) {
			return array(
				'status'      => 400,
				'body'        => wp_json_encode(
					array(
						'error'   => 'invalid_upload_url',
						'message' => 'The upload address is not on SupaBird.',
					)
				),
				'retry_after' => 0,
			);
		}
		$boundary = 'supabird' . wp_generate_password( 24, false );
		$payload  = '';
		foreach ( $files as $file ) {
			$name = str_replace( array( '"', "\r", "\n" ), '', $file['name'] );
			// Reading a file PHP has just received in the temp folder; there is no remote URL involved.
			$data     = file_get_contents( $file['tmp_name'] ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
			$payload .= '--' . $boundary . "\r\n"
				. 'Content-Disposition: form-data; name="images"; filename="' . $name . "\"\r\n"
				. 'Content-Type: ' . $file['type'] . "\r\n\r\n"
				. $data . "\r\n";
		}
		$payload .= '--' . $boundary . "--\r\n";
		return self::send(
			$upload_url,
			array(
				'method'      => 'POST',
				'timeout'     => 60,
				'redirection' => 0,
				'headers'     => array(
					'Authorization' => 'Bearer ' . self::get_key(),
					'Accept'        => 'application/json',
					'Content-Type'  => 'multipart/form-data; boundary=' . $boundary,
				),
				'body'        => $payload,
			)
		);
	}

	/**
	 * Runs wp_remote_request and turns the answer into a plain array.
	 *
	 * @param string $url  Full URL.
	 * @param array  $args wp_remote_request arguments.
	 * @return array{status:int, body:string, retry_after:int}
	 */
	private static function send( $url, $args ) {
		$res = wp_remote_request( $url, $args );
		if ( is_wp_error( $res ) ) {
			return array(
				'status'      => 0,
				'body'        => '',
				'retry_after' => 0,
			);
		}
		return array(
			'status'      => (int) wp_remote_retrieve_response_code( $res ),
			'body'        => (string) wp_remote_retrieve_body( $res ),
			'retry_after' => (int) wp_remote_retrieve_header( $res, 'retry-after' ),
		);
	}
}
