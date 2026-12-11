<?php
/**
 * Admin screens: the SupaBird menu with the composer page, and a box in the post editor.
 *
 * @package Supabird
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Admin screens.
 */
class Supabird_Admin {

	const PAGE_SLUG = 'supabird';

	/**
	 * Hooks.
	 */
	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_action( 'add_meta_boxes', array( __CLASS__, 'add_meta_box' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( SUPABIRD_FILE ), array( __CLASS__, 'action_links' ) );
	}

	/**
	 * Adds the menu: Compose (the composer) and Settings.
	 */
	public static function menu() {
		add_menu_page(
			__( 'SupaBird', 'supabird' ),
			__( 'SupaBird', 'supabird' ),
			supabird_capability(),
			self::PAGE_SLUG,
			array( __CLASS__, 'render_page' ),
			SUPABIRD_URL . 'assets/img/menu-icon.svg',
			58
		);
		add_submenu_page( self::PAGE_SLUG, __( 'Compose', 'supabird' ), __( 'Compose', 'supabird' ), supabird_capability(), self::PAGE_SLUG, array( __CLASS__, 'render_page' ) );
		add_submenu_page( self::PAGE_SLUG, __( 'SupaBird settings', 'supabird' ), __( 'Settings', 'supabird' ), 'manage_options', Supabird_Settings::SLUG, array( 'Supabird_Settings', 'render' ) );
	}

	/**
	 * Adds a Settings link on the Plugins screen.
	 *
	 * @param array $links Existing links.
	 * @return array
	 */
	public static function action_links( $links ) {
		if ( current_user_can( 'manage_options' ) ) {
			array_unshift( $links, '<a href="' . esc_url( Supabird_Settings::url() ) . '">' . esc_html__( 'Settings', 'supabird' ) . '</a>' );
		}
		return $links;
	}

	/**
	 * Post types that get the box: public types with an editor screen.
	 *
	 * @return string[]
	 */
	private static function post_types() {
		$types = get_post_types(
			array(
				'public'  => true,
				'show_ui' => true,
			)
		);
		unset( $types['attachment'] );
		return array_values( $types );
	}

	/**
	 * Loads the composer's script and styles on its page and in the post editor. Everything is local to the plugin.
	 *
	 * @param string $hook Admin page hook.
	 */
	public static function enqueue( $hook ) {
		$is_page   = 'toplevel_page_' . self::PAGE_SLUG === $hook;
		$is_editor = in_array( $hook, array( 'post.php', 'post-new.php' ), true );
		if ( ! $is_page && ! $is_editor ) {
			return;
		}
		if ( ! current_user_can( supabird_capability() ) ) {
			return;
		}
		if ( $is_editor ) {
			$screen = get_current_screen();
			if ( ! $screen || ! in_array( $screen->post_type, self::post_types(), true ) ) {
				return;
			}
		}
		if ( ! Supabird_Api::is_connected() ) {
			return;
		}
		wp_enqueue_style( 'supabird-composer', SUPABIRD_URL . 'assets/css/composer.css', array(), SUPABIRD_VERSION );
		wp_enqueue_style( 'supabird-admin', SUPABIRD_URL . 'assets/css/admin.css', array( 'supabird-composer' ), SUPABIRD_VERSION );
		wp_enqueue_script( 'supabird-admin', SUPABIRD_URL . 'assets/js/supabird-admin.js', array(), SUPABIRD_VERSION, true );
		$account = get_option( Supabird_Api::OPTION_ME, array() );
		wp_localize_script(
			'supabird-admin',
			'supabirdData',
			array(
				'restUrl'     => esc_url_raw( rest_url( Supabird_Rest::NAMESPACE_ID . '/' ) ),
				'nonce'       => wp_create_nonce( 'wp_rest' ),
				'account'     => is_array( $account ) ? $account : array(),
				'settingsUrl' => current_user_can( 'manage_options' ) ? esc_url_raw( Supabird_Settings::url() ) : '',
				'i18n'        => array(
					'close'        => __( 'Close', 'supabird' ),
					'unauthorized' => __( 'SupaBird no longer accepts the key saved on this site. Reconnect on the settings page.', 'supabird' ),
					'session'      => __( 'Your WordPress session has expired. Reload the page and try again.', 'supabird' ),
					'denied'       => __( 'You do not have permission to use SupaBird on this site.', 'supabird' ),
				),
			)
		);
	}

	/**
	 * Notice for screens where SupaBird is not connected yet.
	 */
	private static function not_connected() {
		echo '<p>' . esc_html__( 'SupaBird is not connected yet.', 'supabird' ) . '</p>';
		if ( current_user_can( 'manage_options' ) ) {
			echo '<p><a class="button button-primary" href="' . esc_url( Supabird_Settings::url() ) . '">' . esc_html__( 'Connect SupaBird', 'supabird' ) . '</a></p>';
		} else {
			echo '<p>' . esc_html__( 'Ask an administrator to connect SupaBird in Settings.', 'supabird' ) . '</p>';
		}
	}

	/**
	 * The composer page.
	 */
	public static function render_page() {
		if ( ! current_user_can( supabird_capability() ) ) {
			wp_die( esc_html__( 'You do not have permission to view this page.', 'supabird' ), '', array( 'response' => 403 ) );
		}
		echo '<div class="wrap"><h1>' . esc_html__( 'SupaBird', 'supabird' ) . '</h1>';
		if ( Supabird_Api::is_connected() ) {
			echo '<div id="supabird-page" class="supabird-frame"></div>';
		} else {
			self::not_connected();
		}
		echo '</div>';
	}

	/**
	 * Adds the box to the editor of every public post type.
	 */
	public static function add_meta_box() {
		if ( ! current_user_can( supabird_capability() ) ) {
			return;
		}
		add_meta_box( 'supabird-share', __( 'SupaBird', 'supabird' ), array( __CLASS__, 'render_meta_box' ), self::post_types(), 'side', 'default' );
	}

	/**
	 * The box: a button that opens the composer in a dialog, pre-filled from this post.
	 *
	 * @param WP_Post $post The post being edited.
	 */
	public static function render_meta_box( $post ) {
		if ( ! Supabird_Api::is_connected() ) {
			self::not_connected();
			return;
		}
		$published = 'publish' === get_post_status( $post );
		$link      = $published ? get_permalink( $post ) : '';
		$image     = get_the_post_thumbnail_url( $post, 'large' );
		?>
		<div id="supabird-box"
			data-title="<?php echo esc_attr( get_the_title( $post ) ); ?>"
			data-url="<?php echo esc_url( $link ? $link : '' ); ?>"
			data-image="<?php echo esc_url( $image ? $image : '' ); ?>">
			<p><?php esc_html_e( 'Share this post on social media, now or scheduled.', 'supabird' ); ?></p>
			<p><button type="button" class="button button-primary" id="supabird-open"><?php esc_html_e( 'Share with SupaBird', 'supabird' ); ?></button></p>
			<?php if ( ! $published ) : ?>
				<p class="description"><?php esc_html_e( 'This post is not published yet, so there is no link to share. You can still write the post text.', 'supabird' ); ?></p>
			<?php endif; ?>
		</div>
		<?php
	}
}
