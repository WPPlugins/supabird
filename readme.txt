=== SupaBird ===
Contributors: supabird
Tags: social media scheduler, x, linkedin, threads, bluesky
Requires at least: 6.0
Tested up to: 7.1
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Share your posts and pages to X, LinkedIn, Threads, Bluesky, Instagram and TikTok from WordPress, now or scheduled. Needs a SupaBird account.

== Description ==

**Requires a SupaBird account. SupaBird is a paid service with a free trial.** The plugin itself is free and open source.

[SupaBird](https://supabird.io) is your social media growth agent. It supports all major social media platforms. This plugin puts SupaBird's composer inside WordPress, so you can share what you publish without leaving wp-admin.

**What it does**

* Adds a **SupaBird box to the post and page editor**. Click "Share with SupaBird" and the composer opens, pre-filled with the post's title, its link once it is published, and its featured image.
* Adds a **SupaBird > Compose** screen in wp-admin for posts that are not about a WordPress post.
* Posts to **X, LinkedIn, Threads, Bluesky, Instagram and TikTok** (the networks you connected in SupaBird).
* **Schedule** a post to your next free posting slot, **pick a day and time**, or **post now**.
* **Save to drafts** in SupaBird to finish later.
* Write **threads**, attach **photos** (JPG, PNG, GIF, WebP), and see each network's limits as you type.
* **Undo** a scheduled post right after scheduling it.

**How you connect**

1. Start a free trial at [supabird.io](https://supabird.io) (skip this if you already have an account).
2. In SupaBird, open Profile, then API & Apps, and create an API key.
3. In WordPress, open SupaBird > Settings, paste the key and click Connect.

The key is checked with SupaBird, then stored in your site's database. It is never shown again and never sent to your visitors' browsers: your server talks to SupaBird, and the composer in wp-admin talks to your server.

**What it does not do**

* It does not post anything by itself. Nothing is sent to your social accounts until you click Schedule or Post.
* It does not add anything to your public site: no scripts, no styles, no tracking, no ads, no "Powered by" link.
* It does not upload videos in this version (photos only).

**Who can use it**

Administrators connect the key. By default, Editors and above can share posts. Developers can change this with the `supabird_capability` filter.

== External services ==

This plugin connects to the **SupaBird API** (https://api.supabird.io), the service behind [supabird.io](https://supabird.io). It is needed because SupaBird is what publishes and schedules your posts. Nothing is sent until an administrator pastes an API key and clicks Connect, and nothing is sent in the background.

What is sent, and when:

* **When you click Connect or Test connection** (SupaBird > Settings): your SupaBird API key, to check it and read the account name and plan.
* **When you open the composer** (SupaBird > Compose, or "Share with SupaBird" in the editor): your API key, to load your social sets, the networks you connected and your posting slots.
* **When you click Schedule, Post or Save draft:** the post text, the image links or image files you attached, the networks and time you chose, and your API key. If you attach images from your computer, the image files are sent to SupaBird.
* **When you click Undo on a scheduled post:** the post's id, and your API key.

Your SupaBird API key is sent by your web server only, in an `Authorization` header. It is not sent from visitors' browsers or from the editor's browser.

The service is provided by SupaBird. [Terms of service](https://supabird.io/terms). [Privacy policy](https://supabird.io/privacy).

== Installation ==

1. Upload the `supabird` folder to `/wp-content/plugins/`, or install the plugin from the Plugins screen.
2. Activate it.
3. Open **SupaBird > Settings**, paste your SupaBird API key (SupaBird app: Profile, API & Apps) and click **Connect**.
4. Edit a post and click **Share with SupaBird**, or open **SupaBird > Compose**.

== Frequently Asked Questions ==

= Do I need a SupaBird account? =

Yes. SupaBird is a paid service with a free trial. The plugin needs an active trial or plan: without one, SupaBird answers "SupaBird Pro or trial needed". The plugin itself has no lock, quota or timer.

= Where do I get an API key? =

In the SupaBird app at https://x.supabird.io: Profile, then API & Apps. The key is shown once when you create it.

= Where is my API key stored? =

In your site's `wp_options` table, not autoloaded. It is never printed back on any screen, never added to the page, and removed when you click Disconnect or delete the plugin.

= Does it post automatically when I publish? =

No. You choose, post by post. Nothing is shared until you click Schedule or Post.

= Can it post videos? =

Not in this version. You can attach photos. For videos, use the SupaBird app.

= Which networks are supported? =

X, LinkedIn, Threads, Bluesky, Instagram and TikTok, once connected in SupaBird. Each network's media rules are checked as you attach files. Instagram and TikTok posts need media.

= Who can use the composer on my site? =

By default, users who can edit others' posts (Editors and Administrators). Only Administrators can connect or disconnect the key. To change who can share, add `add_filter( 'supabird_capability', fn() => 'publish_posts' );` to your code.

= Where is the source code? =

The browser script is `assets/js/supabird-admin.js`, built without minification from the readable files in `assets/src/` (`admin.js` and `composer/`) with esbuild. The plugin has no other build step.

== Screenshots ==

1. Connect with your SupaBird API key.
2. Compose a post in wp-admin and pick the networks.
3. "Share with SupaBird" in the post editor opens the composer pre-filled from the post.
4. Scheduled to the next free slot, with Undo.
5. Pick a day and time.

== Changelog ==

= 1.0.0 =
* First release: settings page with API key connection, composer page, post editor box, schedule / pick a time / post now / save draft, photo upload.

== Upgrade Notice ==

= 1.0.0 =
First release.

== Third-party ==

The composer bundles the fonts Plus Jakarta Sans and Source Serif 4 (SIL Open Font License 1.1) in `assets/css/fonts/`, so no font is loaded from the internet.
