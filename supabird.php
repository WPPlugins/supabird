<?php
/**
 * Plugin Name:       SupaBird
 * Plugin URI:        https://supabird.io
 * Description:       Share your posts and pages to X, LinkedIn, Threads, Bluesky, Instagram and TikTok from WordPress, now or scheduled. Requires a SupaBird account.
 * Version:           1.0.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            SupaBird
 * License:           GPLv2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       supabird
 *
 * @package Supabird
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'SUPABIRD_VERSION', '1.0.0' );
define( 'SUPABIRD_FILE', __FILE__ );
define( 'SUPABIRD_DIR', plugin_dir_path( __FILE__ ) );
define( 'SUPABIRD_URL', plugin_dir_url( __FILE__ ) );

require_once SUPABIRD_DIR . 'includes/class-supabird-api.php';
require_once SUPABIRD_DIR . 'includes/class-supabird-rest.php';
require_once SUPABIRD_DIR . 'includes/class-supabird-settings.php';
require_once SUPABIRD_DIR . 'includes/class-supabird-admin.php';

/**
 * Capability needed to share posts to social media with this plugin.
 * Editors and above by default; filter it to widen or narrow who can post as the connected account.
 *
 * @return string
 */
function supabird_capability() {
	$cap = apply_filters( 'supabird_capability', 'edit_others_posts' );
	return is_string( $cap ) && '' !== $cap ? $cap : 'edit_others_posts';
}

/**
 * Starts the plugin.
 */
function supabird_init() {
	Supabird_Rest::init();
	if ( is_admin() ) {
		Supabird_Settings::init();
		Supabird_Admin::init();
	}
}
add_action( 'plugins_loaded', 'supabird_init' );
