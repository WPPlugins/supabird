<?php
/**
 * Settings page: connect with an API key, test the connection, disconnect.
 *
 * @package Supabird
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Settings page.
 */
class Supabird_Settings {

	const SLUG = 'supabird-settings';

	/**
	 * Hooks.
	 */
	public static function init() {
		add_action( 'admin_post_supabird_connect', array( __CLASS__, 'handle_connect' ) );
		add_action( 'admin_post_supabird_test', array( __CLASS__, 'handle_test' ) );
		add_action( 'admin_post_supabird_disconnect', array( __CLASS__, 'handle_disconnect' ) );
	}

	/**
	 * URL of the settings page, with an optional notice code.
	 *
	 * @param string $notice Notice code (one of notices()).
	 * @return string
	 */
	public static function url( $notice = '' ) {
		$url = admin_url( 'admin.php?page=' . self::SLUG );
		return '' === $notice ? $url : add_query_arg( 'supabird_notice', $notice, $url );
	}

	/**
	 * Fixed messages for the notice codes: [ type, text ].
	 *
	 * @return array
	 */
	private static function notices() {
		return array(
			'connected'    => array( 'success', __( 'Connected to SupaBird.', 'supabird' ) ),
			'disconnected' => array( 'success', __( 'Disconnected. The API key was removed from this site.', 'supabird' ) ),
			'ok'           => array( 'success', __( 'The connection works.', 'supabird' ) ),
			'empty'        => array( 'error', __( 'Paste your SupaBird API key first.', 'supabird' ) ),
			'invalid'      => array( 'error', __( 'That key does not work. Check that you copied all of it and that it has not been revoked.', 'supabird' ) ),
			'plan'         => array( 'error', __( 'SupaBird Pro or trial needed. Your key is valid, but the account needs an active trial or plan. Start a free trial at supabird.io, then connect again.', 'supabird' ) ),
			'rate'         => array( 'error', __( 'SupaBird asked us to slow down. Wait a minute and try again.', 'supabird' ) ),
			'unreachable'  => array( 'error', __( 'Could not reach SupaBird. Check that this site can make outgoing requests, then try again.', 'supabird' ) ),
		);
	}

	/**
	 * Checks a key with GET /v1/me. Returns [ notice code, account array|null ].
	 *
	 * @param string|null $key Key to test, or null for the stored one.
	 * @return array
	 */
	private static function check( $key = null ) {
		$res = Supabird_Api::request( 'GET', '/v1/me', null, $key );
		if ( 200 === $res['status'] ) {
			$me = json_decode( $res['body'], true );
			if ( is_array( $me ) ) {
				return array(
					'ok',
					array(
						'name'       => isset( $me['name'] ) ? sanitize_text_field( (string) $me['name'] ) : '',
						'x_username' => isset( $me['x_username'] ) ? sanitize_text_field( (string) $me['x_username'] ) : '',
						'plan'       => isset( $me['plan'] ) ? sanitize_key( (string) $me['plan'] ) : '',
					),
				);
			}
			return array( 'unreachable', null );
		}
		$codes = array(
			401 => 'invalid',
			402 => 'plan',
			429 => 'rate',
		);
		return array( $codes[ $res['status'] ] ?? 'unreachable', null );
	}

	/**
	 * Checks the nonce and the capability, then returns.
	 *
	 * @param string $action Nonce action.
	 */
	private static function guard( $action ) {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You do not have permission to do this.', 'supabird' ), '', array( 'response' => 403 ) );
		}
		check_admin_referer( $action );
	}

	/**
	 * Saves a key after GET /v1/me accepts it.
	 */
	public static function handle_connect() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You do not have permission to do this.', 'supabird' ), '', array( 'response' => 403 ) );
		}
		check_admin_referer( 'supabird_connect' );
		$raw = isset( $_POST['supabird_api_key'] ) ? sanitize_text_field( wp_unslash( $_POST['supabird_api_key'] ) ) : '';
		$key = Supabird_Api::clean_key( $raw );
		if ( '' === $key ) {
			wp_safe_redirect( self::url( 'empty' ) );
			exit;
		}
		list( $notice, $account ) = self::check( $key );
		if ( 'ok' === $notice && $account ) {
			update_option( Supabird_Api::OPTION_KEY, $key, false );
			update_option( Supabird_Api::OPTION_ME, $account, false );
			$notice = 'connected';
		}
		wp_safe_redirect( self::url( $notice ) );
		exit;
	}

	/**
	 * Tests the stored key.
	 */
	public static function handle_test() {
		self::guard( 'supabird_test' );
		list( $notice, $account ) = self::check();
		if ( 'ok' === $notice && $account ) {
			update_option( Supabird_Api::OPTION_ME, $account, false );
		}
		wp_safe_redirect( self::url( $notice ) );
		exit;
	}

	/**
	 * Removes the key and the cached account.
	 */
	public static function handle_disconnect() {
		self::guard( 'supabird_disconnect' );
		delete_option( Supabird_Api::OPTION_KEY );
		delete_option( Supabird_Api::OPTION_ME );
		wp_safe_redirect( self::url( 'disconnected' ) );
		exit;
	}

	/**
	 * Prints the settings page.
	 */
	public static function render() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You do not have permission to view this page.', 'supabird' ), '', array( 'response' => 403 ) );
		}
		$connected = Supabird_Api::is_connected();
		$account   = get_option( Supabird_Api::OPTION_ME, array() );
		$account   = is_array( $account ) ? $account : array();
		$notices   = self::notices();
		$code      = isset( $_GET['supabird_notice'] ) ? sanitize_key( wp_unslash( $_GET['supabird_notice'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Only picks one of a fixed list of messages.
		?>
		<div class="wrap">
			<h1><?php esc_html_e( 'SupaBird', 'supabird' ); ?></h1>
			<?php if ( isset( $notices[ $code ] ) ) : ?>
				<div class="notice notice-<?php echo esc_attr( $notices[ $code ][0] ); ?> is-dismissible"><p><?php echo esc_html( $notices[ $code ][1] ); ?></p></div>
			<?php endif; ?>

			<p>
				<?php esc_html_e( 'SupaBird is your social media growth agent. This plugin shares your posts and pages to X, LinkedIn, Threads, Bluesky, Instagram and TikTok from WordPress, now or scheduled.', 'supabird' ); ?>
			</p>
			<p>
				<strong><?php esc_html_e( 'Requires a SupaBird account. SupaBird is a paid service with a free trial.', 'supabird' ); ?></strong>
				<a href="https://supabird.io" target="_blank" rel="noopener noreferrer"><?php esc_html_e( 'Start your free trial', 'supabird' ); ?></a>
			</p>

			<h2><?php esc_html_e( 'Connection', 'supabird' ); ?></h2>
			<?php if ( $connected ) : ?>
				<p>
					<?php
					$who = isset( $account['name'] ) && '' !== $account['name'] ? $account['name'] : __( 'your SupaBird account', 'supabird' );
					if ( ! empty( $account['x_username'] ) ) {
						$who .= ' (@' . $account['x_username'] . ')';
					}
					/* translators: %s: the SupaBird account name, for example "Mikey (@mike_dupa)". */
					echo esc_html( sprintf( __( 'Connected as %s.', 'supabird' ), $who ) );
					if ( ! empty( $account['plan'] ) ) {
						echo ' ';
						/* translators: %s: plan name, for example "pro" or "trial". */
						echo esc_html( sprintf( __( 'Plan: %s.', 'supabird' ), $account['plan'] ) );
					}
					?>
				</p>
				<p>
					<?php esc_html_e( 'The API key is stored on this site and is never shown again.', 'supabird' ); ?>
					<?php if ( current_user_can( supabird_capability() ) ) : ?>
						<a href="<?php echo esc_url( admin_url( 'admin.php?page=supabird' ) ); ?>"><?php esc_html_e( 'Open the composer', 'supabird' ); ?></a>
					<?php endif; ?>
				</p>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="display:inline-block;margin-right:8px">
					<input type="hidden" name="action" value="supabird_test" />
					<?php wp_nonce_field( 'supabird_test' ); ?>
					<?php submit_button( __( 'Test connection', 'supabird' ), 'secondary', 'supabird_test_btn', false ); ?>
				</form>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="display:inline-block">
					<input type="hidden" name="action" value="supabird_disconnect" />
					<?php wp_nonce_field( 'supabird_disconnect' ); ?>
					<?php submit_button( __( 'Disconnect', 'supabird' ), 'delete', 'supabird_disconnect_btn', false ); ?>
				</form>
			<?php else : ?>
				<ol>
					<li><?php esc_html_e( 'Start a free trial at supabird.io (skip this if you already have an account).', 'supabird' ); ?></li>
					<li>
						<?php esc_html_e( 'In SupaBird, open Profile, then API & Apps, and create an API key.', 'supabird' ); ?>
						<a href="https://x.supabird.io" target="_blank" rel="noopener noreferrer"><?php esc_html_e( 'Open SupaBird', 'supabird' ); ?></a>
					</li>
					<li><?php esc_html_e( 'Paste the key below.', 'supabird' ); ?></li>
				</ol>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="supabird_connect" />
					<?php wp_nonce_field( 'supabird_connect' ); ?>
					<table class="form-table" role="presentation">
						<tr>
							<th scope="row"><label for="supabird_api_key"><?php esc_html_e( 'API key', 'supabird' ); ?></label></th>
							<td>
								<input type="password" id="supabird_api_key" name="supabird_api_key" class="regular-text" autocomplete="off" spellcheck="false" placeholder="sb_live_…" />
								<p class="description"><?php esc_html_e( 'The key is checked with SupaBird, then stored in this site’s database. It is never sent to your visitors or shown again.', 'supabird' ); ?></p>
							</td>
						</tr>
					</table>
					<p class="description">
						<?php
						printf(
							/* translators: 1: link to the SupaBird terms, 2: link to the SupaBird privacy policy. */
							esc_html__( 'By connecting, you allow this site to send what you choose to share (post text, images, schedule) to api.supabird.io. See the %1$s and the %2$s.', 'supabird' ),
							'<a href="https://supabird.io/terms" target="_blank" rel="noopener noreferrer">' . esc_html__( 'terms', 'supabird' ) . '</a>',
							'<a href="https://supabird.io/privacy" target="_blank" rel="noopener noreferrer">' . esc_html__( 'privacy policy', 'supabird' ) . '</a>'
						);
						?>
					</p>
					<?php submit_button( __( 'Connect', 'supabird' ) ); ?>
				</form>
			<?php endif; ?>
		</div>
		<?php
	}
}
