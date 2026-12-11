<?php
/**
 * Runs when the plugin is deleted from the Plugins screen: removes the stored API key and account.
 *
 * @package Supabird
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'supabird_api_key' );
delete_option( 'supabird_account' );
