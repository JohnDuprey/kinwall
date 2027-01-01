import m0192 from '../migrations/0192_completion_log_progress.sql';
import m0193 from '../migrations/0193_chore_school_days_only.sql';
import m0194 from '../migrations/0194_phone_encryption.sql';
import m0195 from '../migrations/0195_village.sql';
import m0196 from '../migrations/0196_village_group_nonce.sql';
import m0197 from '../migrations/0197_village_share_ids.sql';
import m0198 from '../migrations/0198_village_signatures.sql';
import m0199 from '../migrations/0199_village_trips.sql';
import m0200 from '../migrations/0200_village_claims.sql';
import m0201 from '../migrations/0201_village_delivery.sql';
import m0202 from '../migrations/0202_village_group_blocks.sql';
import m0203 from '../migrations/0203_village_limits.sql';
import m0204 from '../migrations/0204_village_author_ids.sql';
import m0205 from '../migrations/0205_village_write_guards.sql';
import m0206 from '../migrations/0206_village_fair_delivery.sql';
import m0207 from '../migrations/0207_village_fair_limits.sql';
import m0208 from '../migrations/0208_village_counters.sql';
import m0209 from '../migrations/0209_village_storage_bounds.sql';
import m0210 from '../migrations/0210_village_names.sql';
import m0211 from '../migrations/0211_village_trip_invites.sql';
import m0212 from '../migrations/0212_village_reads.sql';
import m0213 from '../migrations/0213_rate_limit_expiry.sql';
import m0214 from '../migrations/0214_village_trip_rosters.sql';
import m0215 from '../migrations/0215_village_one_trip_share.sql';
import m0216 from '../migrations/0216_village_places.sql';
import m0217 from '../migrations/0217_village_place_images_cleared.sql';
import m0218 from '../migrations/0218_medicine_activity_starts.sql';
import m0219 from '../migrations/0219_medicine_activity_gone_grace.sql';
import m0220 from '../migrations/0220_meal_pantry.sql';
import m0221 from '../migrations/0221_stay_links.sql';
import m0191 from '../migrations/0191_pair_unpair_proof.sql';
import m0172 from '../migrations/0172_routine_device_platform.sql';
import m0179 from '../migrations/0179_list_item_got_on.sql';
import m0181 from '../migrations/0181_read_source_refinements.sql';
import m0182 from '../migrations/0182_recipe_custom_types.sql';
import m0183 from '../migrations/0183_wrapped_cache.sql';
import m0184 from '../migrations/0184_kudos.sql';
import m0186 from '../migrations/0186_together_goal.sql';
import m0185 from '../migrations/0185_family_questions.sql';
import m0187 from '../migrations/0187_meal_brunch_cooks.sql';
import m0188 from '../migrations/0188_wrapped_cache_refresh.sql';
import m0189 from '../migrations/0189_pantry_occasions.sql';
import m0190 from '../migrations/0190_recipe_share_links.sql';
import m0178 from '../migrations/0178_query_read_sources.sql';
import m0174 from '../migrations/0174_member_helper.sql';
import m0175 from '../migrations/0175_oauth_refresh_live_index.sql';
import m0177 from '../migrations/0177_meal_kit_servings.sql';
import m0176 from '../migrations/0176_background_read_indexes.sql';
import m0173 from '../migrations/0173_bonus_free_time.sql';
import m0171 from '../migrations/0171_school_lunch.sql';
import m0170 from '../migrations/0170_reward_drops.sql';
import m0169 from '../migrations/0169_reward_stock.sql';
import m0168 from '../migrations/0168_countdown_gates.sql';
import m0167 from '../migrations/0167_holiday_shop.sql';
import m0166 from '../migrations/0166_birthday_welcome_receipts.sql';
import m0165 from '../migrations/0165_birthday_welcome.sql';
import m0164 from '../migrations/0164_countdown_messages.sql';
import m0163 from '../migrations/0163_countdown.sql';
import m0162 from '../migrations/0162_ready_to_cook.sql';
import m0161 from '../migrations/0161_meal_kits.sql';
import m0160 from '../migrations/0160_recipe_types.sql';
import m0159 from '../migrations/0159_trip_care.sql';
import m0158 from '../migrations/0158_trips_away.sql';
import m0149 from '../migrations/0149_chore_dismissals.sql';
import m0150 from '../migrations/0150_school.sql';
import m0151 from '../migrations/0151_schoolwork.sql';
import m0152 from '../migrations/0152_school_enrolled.sql';
import m0153 from '../migrations/0153_school_records.sql';
import m0154 from '../migrations/0154_school_days.sql';
import m0155 from '../migrations/0155_chore_one_of.sql';
import m0156 from '../migrations/0156_member_sees_family.sql';
import m0157 from '../migrations/0157_recipe_tags.sql';
import m0148 from '../migrations/0148_recipe_cooking_index.sql';
import m0147 from '../migrations/0147_inbox.sql';
import m0146 from '../migrations/0146_weekly_planning.sql';
import m0145 from '../migrations/0145_events_long_reminders_index.sql';
import m0144 from '../migrations/0144_chore_organisation.sql';
import m0143 from '../migrations/0143_list_purpose.sql';
import m0141 from '../migrations/0141_android_push_gateway.sql';
import m0142 from '../migrations/0142_chore_groups.sql';
import m0140 from '../migrations/0140_meal_event_index.sql';
import m0139 from '../migrations/0139_daily_points.sql';
import m0138 from '../migrations/0138_list_reads.sql';
import m0137 from '../migrations/0137_refresh_reads.sql';
import m0136 from '../migrations/0136_read_hotspots.sql';
import m0135 from '../migrations/0135_chores_member_index.sql';
import m0134 from '../migrations/0134_event_follows.sql';
import m0132 from '../migrations/0132_announcements.sql';
import m0133 from '../migrations/0133_medicine_live_activities.sql';
import m0130 from '../migrations/0130_routine_enrollment.sql';
import m0131 from '../migrations/0131_routine_chore_names.sql';
// Every migration, bundled as text by wrangler (.sql files are Text modules). Keep in sync with
// server/migrations/ - test/migrate.test.ts fails if a file is missing here.
import type { Migration } from './migrate.ts';
import m0128 from '../migrations/0128_routine_mode.sql';
import m0129 from '../migrations/0129_routine_apps.sql';
import m0001 from '../migrations/0001_init.sql';
import m0002 from '../migrations/0002_security.sql';
import m0003 from '../migrations/0003_ics_fingerprint.sql';
import m0004 from '../migrations/0004_pairings.sql';
import m0005 from '../migrations/0005_passkeys.sql';
import m0006 from '../migrations/0006_event_member_overrides.sql';
import m0007 from '../migrations/0007_series_member_overrides.sql';
import m0008 from '../migrations/0008_calendar_multi_member.sql';
import m0009 from '../migrations/0009_calendar_kind_from_account.sql';
import m0010 from '../migrations/0010_lists.sql';
import m0011 from '../migrations/0011_categories.sql';
import m0012 from '../migrations/0012_sort_order.sql';
import m0013 from '../migrations/0013_push.sql';
import m0014 from '../migrations/0014_oauth.sql';
import m0015 from '../migrations/0015_pairings_ip.sql';
import m0016 from '../migrations/0016_host_events_rate_limits.sql';
import m0017 from '../migrations/0017_recovery_codes.sql';
import m0018 from '../migrations/0018_list_item_event.sql';
import m0019 from '../migrations/0019_travel_time.sql';
import m0020 from '../migrations/0020_points_awarded.sql';
import m0021 from '../migrations/0021_list_item_priority_steps.sql';
import m0022 from '../migrations/0022_notifications.sql';
import m0023 from '../migrations/0023_list_sort_priority_levels.sql';
import m0024 from '../migrations/0024_notes.sql';
import m0025 from '../migrations/0025_stickers.sql';
import m0026 from '../migrations/0026_snapshot.sql';
import m0027 from '../migrations/0027_chore_checklist.sql';
import m0028 from '../migrations/0028_photos.sql';
import m0029 from '../migrations/0029_device_owner.sql';
import m0030 from '../migrations/0030_list_notification_links.sql';
import m0031 from '../migrations/0031_trackers.sql';
import m0032 from '../migrations/0032_plugins.sql';
import m0033 from '../migrations/0033_activity_chores.sql';
import m0034 from '../migrations/0034_meals.sql';
import m0035 from '../migrations/0035_oauth_owner.sql';
import m0036 from '../migrations/0036_calendar_display_edit.sql';
import m0037 from '../migrations/0037_member_transitions.sql';
import m0038 from '../migrations/0038_chore_approval.sql';
import m0039 from '../migrations/0039_rewards.sql';
import m0040 from '../migrations/0040_groceries.sql';
import m0041 from '../migrations/0041_item_names.sql';
import m0042 from '../migrations/0042_recipe_import.sql';
import m0043 from '../migrations/0043_recipe_times.sql';
import m0044 from '../migrations/0044_meal_eaters.sql';
import m0045 from '../migrations/0045_meal_calendar_event.sql';
import m0046 from '../migrations/0046_recipe_steps.sql';
import m0047 from '../migrations/0047_recipe_ratings.sql';
import m0048 from '../migrations/0048_event_sync_source.sql';
import m0049 from '../migrations/0049_recipe_shares.sql';
import m0050 from '../migrations/0050_chore_archive.sql';
import m0051 from '../migrations/0051_member_grown_up.sql';
import m0052 from '../migrations/0052_contacts.sql';
import m0053 from '../migrations/0053_check_ins.sql';
import m0054 from '../migrations/0054_temp_checks.sql';
import m0055 from '../migrations/0055_goal_journal.sql';
import m0056 from '../migrations/0056_medications.sql';
import m0057 from '../migrations/0057_recipe_basics.sql';
import m0058 from '../migrations/0058_battery_drained.sql';
import m0059 from '../migrations/0059_live_activity_tokens.sql';
import m0060 from '../migrations/0060_member_nudges.sql';
import m0061 from '../migrations/0061_google_photos.sql';
import m0062 from '../migrations/0062_google_photos_web.sql';
import m0063 from '../migrations/0063_private_journals.sql';
import m0064 from '../migrations/0064_oauth_device_app.sql';
import m0065 from '../migrations/0065_device_kinds.sql';
import m0066 from '../migrations/0066_no_grownup_paired_devices.sql';
import m0067 from '../migrations/0067_widget_keys.sql';
import m0068 from '../migrations/0068_calendar_filters.sql';
import m0069 from '../migrations/0069_event_hidden.sql';
import m0070 from '../migrations/0070_item_tags.sql';
import m0071 from '../migrations/0071_event_window_indexes.sql';
import m0072 from '../migrations/0072_sent_notifications_sent_at.sql';
import m0073 from '../migrations/0073_event_busy.sql';
import m0074 from '../migrations/0074_list_items_rev.sql';
import m0075 from '../migrations/0075_chore_completion_indexes.sql';
import m0076 from '../migrations/0076_list_catalogs.sql';
import m0077 from '../migrations/0077_google_photos_account.sql';
import m0078 from '../migrations/0078_list_added_by.sql';
import m0079 from '../migrations/0079_pin_peach_scheme.sql';
import m0080 from '../migrations/0080_security_events.sql';
import m0081 from '../migrations/0081_newscast.sql';
import m0082 from '../migrations/0082_chore_library.sql';
import m0083 from '../migrations/0083_coloring_pages.sql';
import m0084 from '../migrations/0084_pin_sage_scheme.sql';
import m0085 from '../migrations/0085_item_barcodes.sql';
import m0086 from '../migrations/0086_privacy_trail.sql';
import m0087 from '../migrations/0087_connected_app_push.sql';
import m0088 from '../migrations/0088_default_lists.sql';
import m0089 from '../migrations/0089_library.sql';
import m0090 from '../migrations/0090_library_lending.sql';
import m0091 from '../migrations/0091_library_borrowing.sql';
import m0092 from '../migrations/0092_calendar_sync_failures.sql';
import m0093 from '../migrations/0093_library_wishlist.sql';
import m0094 from '../migrations/0094_pin_eucalyptus_scheme.sql';
import m0095 from '../migrations/0095_bonus_points.sql';
import m0096 from '../migrations/0096_member_pictures.sql';
import m0097 from '../migrations/0097_plugin_inbox.sql';
import m0098 from '../migrations/0098_library_format.sql';
import m0099 from '../migrations/0099_library_details.sql';
import m0100 from '../migrations/0100_restaurants.sql';
import m0101 from '../migrations/0101_meal_orders.sql';
import m0102 from '../migrations/0102_polls.sql';
import m0103 from '../migrations/0103_library_shelf.sql';
import m0104 from '../migrations/0104_meal_status_cooked.sql';
import m0105 from '../migrations/0105_plugin_reviewed.sql';
import m0106 from '../migrations/0106_plugin_heartbeats.sql';
import m0107 from '../migrations/0107_calendar_error_code.sql';
import m0108 from '../migrations/0108_list_item_for.sql';
import m0109 from '../migrations/0109_medication_refills.sql';
import m0110 from '../migrations/0110_chore_timer.sql';
import m0111 from '../migrations/0111_outings.sql';
import m0112 from '../migrations/0112_outing_feeds.sql';
import m0113 from '../migrations/0113_chore_suggestions.sql';
import m0114 from '../migrations/0114_recipe_favorites.sql';
import m0115 from '../migrations/0115_reward_shares.sql';
import m0116 from '../migrations/0116_list_item_on_sale.sql';
import m0117 from '../migrations/0117_store_aisles_catalog.sql';
import m0118 from '../migrations/0118_notification_by.sql';
import m0119 from '../migrations/0119_member_language.sql';
import m0120 from '../migrations/0120_task_sync.sql';
import m0121 from '../migrations/0121_chore_goals.sql';
import m0122 from '../migrations/0122_reward_milestones.sql';
import m0123 from '../migrations/0123_native_push.sql';
import m0124 from '../migrations/0124_push_gateway.sql';
import m0125 from '../migrations/0125_push_retries.sql';
import m0126 from '../migrations/0126_upkeep.sql';
import m0127 from '../migrations/0127_upkeep_completion.sql';

import m0180 from '../migrations/0180_pets.sql';

export const MIGRATIONS: Migration[] = [
  { name: '0001_init.sql', sql: m0001 },
  { name: '0002_security.sql', sql: m0002 },
  { name: '0003_ics_fingerprint.sql', sql: m0003 },
  { name: '0004_pairings.sql', sql: m0004 },
  { name: '0005_passkeys.sql', sql: m0005 },
  { name: '0006_event_member_overrides.sql', sql: m0006 },
  { name: '0007_series_member_overrides.sql', sql: m0007 },
  { name: '0008_calendar_multi_member.sql', sql: m0008 },
  { name: '0009_calendar_kind_from_account.sql', sql: m0009 },
  { name: '0010_lists.sql', sql: m0010 },
  { name: '0011_categories.sql', sql: m0011 },
  { name: '0012_sort_order.sql', sql: m0012 },
  { name: '0013_push.sql', sql: m0013 },
  { name: '0014_oauth.sql', sql: m0014 },
  { name: '0015_pairings_ip.sql', sql: m0015 },
  { name: '0016_host_events_rate_limits.sql', sql: m0016 },
  { name: '0017_recovery_codes.sql', sql: m0017 },
  { name: '0018_list_item_event.sql', sql: m0018 },
  { name: '0019_travel_time.sql', sql: m0019 },
  { name: '0020_points_awarded.sql', sql: m0020 },
  { name: '0021_list_item_priority_steps.sql', sql: m0021 },
  { name: '0022_notifications.sql', sql: m0022 },
  { name: '0023_list_sort_priority_levels.sql', sql: m0023 },
  { name: '0024_notes.sql', sql: m0024 },
  { name: '0025_stickers.sql', sql: m0025 },
  { name: '0026_snapshot.sql', sql: m0026 },
  { name: '0027_chore_checklist.sql', sql: m0027 },
  { name: '0028_photos.sql', sql: m0028 },
  { name: '0029_device_owner.sql', sql: m0029 },
  { name: '0030_list_notification_links.sql', sql: m0030 },
  { name: '0031_trackers.sql', sql: m0031 },
  { name: '0032_plugins.sql', sql: m0032 },
  { name: '0033_activity_chores.sql', sql: m0033 },
  { name: '0034_meals.sql', sql: m0034 },
  { name: '0035_oauth_owner.sql', sql: m0035 },
  { name: '0036_calendar_display_edit.sql', sql: m0036 },
  { name: '0037_member_transitions.sql', sql: m0037 },
  { name: '0038_chore_approval.sql', sql: m0038 },
  { name: '0039_rewards.sql', sql: m0039 },
  { name: '0040_groceries.sql', sql: m0040 },
  { name: '0041_item_names.sql', sql: m0041 },
  { name: '0042_recipe_import.sql', sql: m0042 },
  { name: '0043_recipe_times.sql', sql: m0043 },
  { name: '0044_meal_eaters.sql', sql: m0044 },
  { name: '0045_meal_calendar_event.sql', sql: m0045 },
  { name: '0046_recipe_steps.sql', sql: m0046 },
  { name: '0047_recipe_ratings.sql', sql: m0047 },
  { name: '0048_event_sync_source.sql', sql: m0048 },
  { name: '0049_recipe_shares.sql', sql: m0049 },
  { name: '0050_chore_archive.sql', sql: m0050 },
  { name: '0051_member_grown_up.sql', sql: m0051 },
  { name: '0052_contacts.sql', sql: m0052 },
  { name: '0053_check_ins.sql', sql: m0053 },
  { name: '0054_temp_checks.sql', sql: m0054 },
  { name: '0055_goal_journal.sql', sql: m0055 },
  { name: '0056_medications.sql', sql: m0056 },
  { name: '0057_recipe_basics.sql', sql: m0057 },
  { name: '0058_battery_drained.sql', sql: m0058 },
  { name: '0059_live_activity_tokens.sql', sql: m0059 },
  { name: '0060_member_nudges.sql', sql: m0060 },
  { name: '0061_google_photos.sql', sql: m0061 },
  { name: '0062_google_photos_web.sql', sql: m0062 },
  { name: '0063_private_journals.sql', sql: m0063 },
  { name: '0064_oauth_device_app.sql', sql: m0064 },
  { name: '0065_device_kinds.sql', sql: m0065 },
  { name: '0066_no_grownup_paired_devices.sql', sql: m0066 },
  { name: '0067_widget_keys.sql', sql: m0067 },
  { name: '0068_calendar_filters.sql', sql: m0068 },
  { name: '0069_event_hidden.sql', sql: m0069 },
  { name: '0070_item_tags.sql', sql: m0070 },
  { name: '0071_event_window_indexes.sql', sql: m0071 },
  { name: '0072_sent_notifications_sent_at.sql', sql: m0072 },
  { name: '0073_event_busy.sql', sql: m0073 },
  { name: '0074_list_items_rev.sql', sql: m0074 },
  { name: '0075_chore_completion_indexes.sql', sql: m0075 },
  { name: '0076_list_catalogs.sql', sql: m0076 },
  { name: '0077_google_photos_account.sql', sql: m0077 },
  { name: '0078_list_added_by.sql', sql: m0078 },
  { name: '0079_pin_peach_scheme.sql', sql: m0079 },
  { name: '0080_security_events.sql', sql: m0080 },
  { name: '0081_newscast.sql', sql: m0081 },
  { name: '0082_chore_library.sql', sql: m0082 },
  { name: '0083_coloring_pages.sql', sql: m0083 },
  { name: '0084_pin_sage_scheme.sql', sql: m0084 },
  { name: '0085_item_barcodes.sql', sql: m0085 },
  { name: '0086_privacy_trail.sql', sql: m0086 },
  { name: '0087_connected_app_push.sql', sql: m0087 },
  { name: '0088_default_lists.sql', sql: m0088 },
  { name: '0089_library.sql', sql: m0089 },
  { name: '0090_library_lending.sql', sql: m0090 },
  { name: '0091_library_borrowing.sql', sql: m0091 },
  { name: '0092_calendar_sync_failures.sql', sql: m0092 },
  { name: '0093_library_wishlist.sql', sql: m0093 },
  { name: '0094_pin_eucalyptus_scheme.sql', sql: m0094 },
  { name: '0095_bonus_points.sql', sql: m0095 },
  { name: '0096_member_pictures.sql', sql: m0096 },
  { name: '0097_plugin_inbox.sql', sql: m0097 },
  { name: '0098_library_format.sql', sql: m0098 },
  { name: '0099_library_details.sql', sql: m0099 },
  { name: '0100_restaurants.sql', sql: m0100 },
  { name: '0101_meal_orders.sql', sql: m0101 },
  { name: '0102_polls.sql', sql: m0102 },
  { name: '0103_library_shelf.sql', sql: m0103 },
  { name: '0104_meal_status_cooked.sql', sql: m0104 },
  { name: '0105_plugin_reviewed.sql', sql: m0105 },
  { name: '0106_plugin_heartbeats.sql', sql: m0106 },
  { name: '0107_calendar_error_code.sql', sql: m0107 },
  { name: '0108_list_item_for.sql', sql: m0108 },
  { name: '0109_medication_refills.sql', sql: m0109 },
  { name: '0110_chore_timer.sql', sql: m0110 },
  { name: '0111_outings.sql', sql: m0111 },
  { name: '0112_outing_feeds.sql', sql: m0112 },
  { name: '0113_chore_suggestions.sql', sql: m0113 },
  { name: '0114_recipe_favorites.sql', sql: m0114 },
  { name: '0115_reward_shares.sql', sql: m0115 },
  { name: '0116_list_item_on_sale.sql', sql: m0116 },
  { name: '0117_store_aisles_catalog.sql', sql: m0117 },
  { name: '0118_notification_by.sql', sql: m0118 },
  { name: '0119_member_language.sql', sql: m0119 },
  { name: '0120_task_sync.sql', sql: m0120 },
  { name: '0121_chore_goals.sql', sql: m0121 },
  { name: '0122_reward_milestones.sql', sql: m0122 },
  { name: '0123_native_push.sql', sql: m0123 },
  { name: '0124_push_gateway.sql', sql: m0124 },
  { name: '0125_push_retries.sql', sql: m0125 },
  { name: '0126_upkeep.sql', sql: m0126 },
  { name: '0127_upkeep_completion.sql', sql: m0127 },
  { name: '0128_routine_mode.sql', sql: m0128 },
  { name: '0129_routine_apps.sql', sql: m0129 },
  { name: '0130_routine_enrollment.sql', sql: m0130 },
  { name: '0131_routine_chore_names.sql', sql: m0131 },
  { name: '0132_announcements.sql', sql: m0132 },
  { name: '0133_medicine_live_activities.sql', sql: m0133 },
  { name: '0134_event_follows.sql', sql: m0134 },
  { name: '0135_chores_member_index.sql', sql: m0135 },
  { name: '0136_read_hotspots.sql', sql: m0136 },
  { name: '0137_refresh_reads.sql', sql: m0137 },
  { name: '0138_list_reads.sql', sql: m0138 },
  { name: '0139_daily_points.sql', sql: m0139 },
  { name: '0140_meal_event_index.sql', sql: m0140 },
  { name: '0141_android_push_gateway.sql', sql: m0141 },
  { name: '0142_chore_groups.sql', sql: m0142 },
  { name: '0143_list_purpose.sql', sql: m0143 },
  { name: '0144_chore_organisation.sql', sql: m0144 },
  { name: '0145_events_long_reminders_index.sql', sql: m0145 },
  { name: '0146_weekly_planning.sql', sql: m0146 },
  { name: '0147_inbox.sql', sql: m0147 },
  { name: '0148_recipe_cooking_index.sql', sql: m0148 },
  { name: '0149_chore_dismissals.sql', sql: m0149 },
  { name: '0150_school.sql', sql: m0150 },
  { name: '0151_schoolwork.sql', sql: m0151 },
  { name: '0152_school_enrolled.sql', sql: m0152 },
  { name: '0153_school_records.sql', sql: m0153 },
  { name: '0154_school_days.sql', sql: m0154 },
  { name: '0155_chore_one_of.sql', sql: m0155 },
  { name: '0156_member_sees_family.sql', sql: m0156 },
  { name: '0157_recipe_tags.sql', sql: m0157 },
  { name: '0158_trips_away.sql', sql: m0158 },
  { name: '0159_trip_care.sql', sql: m0159 },
  { name: '0160_recipe_types.sql', sql: m0160 },
  { name: '0161_meal_kits.sql', sql: m0161 },
  { name: '0162_ready_to_cook.sql', sql: m0162 },
  { name: '0163_countdown.sql', sql: m0163 },
  { name: '0164_countdown_messages.sql', sql: m0164 },
  { name: '0165_birthday_welcome.sql', sql: m0165 },
  { name: '0166_birthday_welcome_receipts.sql', sql: m0166 },
  { name: '0167_holiday_shop.sql', sql: m0167 },
  { name: '0168_countdown_gates.sql', sql: m0168 },
  { name: '0169_reward_stock.sql', sql: m0169 },
  { name: '0170_reward_drops.sql', sql: m0170 },
  { name: '0171_school_lunch.sql', sql: m0171 },
  { name: '0172_routine_device_platform.sql', sql: m0172 },
  { name: '0173_bonus_free_time.sql', sql: m0173 },
  { name: '0174_member_helper.sql', sql: m0174 },
  { name: '0175_oauth_refresh_live_index.sql', sql: m0175 },
  { name: '0176_background_read_indexes.sql', sql: m0176 },
  { name: '0177_meal_kit_servings.sql', sql: m0177 },
  { name: '0178_query_read_sources.sql', sql: m0178 },
  { name: '0179_list_item_got_on.sql', sql: m0179 },
  { name: '0180_pets.sql', sql: m0180 },
  { name: '0181_read_source_refinements.sql', sql: m0181 },
  { name: '0182_recipe_custom_types.sql', sql: m0182 },
  { name: '0183_wrapped_cache.sql', sql: m0183 },
  { name: '0184_kudos.sql', sql: m0184 },
  { name: '0186_together_goal.sql', sql: m0186 },
  { name: '0185_family_questions.sql', sql: m0185 },
  { name: '0187_meal_brunch_cooks.sql', sql: m0187 },
  { name: '0188_wrapped_cache_refresh.sql', sql: m0188 },
  { name: '0189_pantry_occasions.sql', sql: m0189 },
  { name: '0190_recipe_share_links.sql', sql: m0190 },
  { name: '0191_pair_unpair_proof.sql', sql: m0191 },
  { name: '0192_completion_log_progress.sql', sql: m0192 },
  { name: '0193_chore_school_days_only.sql', sql: m0193 },
  { name: '0194_phone_encryption.sql', sql: m0194 },
  { name: '0195_village.sql', sql: m0195 },
  { name: '0196_village_group_nonce.sql', sql: m0196 },
  { name: '0197_village_share_ids.sql', sql: m0197 },
  { name: '0198_village_signatures.sql', sql: m0198 },
  { name: '0199_village_trips.sql', sql: m0199 },
  { name: '0200_village_claims.sql', sql: m0200 },
  { name: '0201_village_delivery.sql', sql: m0201 },
  { name: '0202_village_group_blocks.sql', sql: m0202 },
  { name: '0203_village_limits.sql', sql: m0203 },
  { name: '0204_village_author_ids.sql', sql: m0204 },
  { name: '0205_village_write_guards.sql', sql: m0205 },
  { name: '0206_village_fair_delivery.sql', sql: m0206 },
  { name: '0207_village_fair_limits.sql', sql: m0207 },
  { name: '0208_village_counters.sql', sql: m0208 },
  { name: '0209_village_storage_bounds.sql', sql: m0209 },
  { name: '0210_village_names.sql', sql: m0210 },
  { name: '0211_village_trip_invites.sql', sql: m0211 },
  { name: '0212_village_reads.sql', sql: m0212 },
  { name: '0213_rate_limit_expiry.sql', sql: m0213 },
  { name: '0214_village_trip_rosters.sql', sql: m0214 },
  { name: '0215_village_one_trip_share.sql', sql: m0215 },
  { name: '0216_village_places.sql', sql: m0216 },
  { name: '0217_village_place_images_cleared.sql', sql: m0217 },
  { name: '0218_medicine_activity_starts.sql', sql: m0218 },
  { name: '0219_medicine_activity_gone_grace.sql', sql: m0219 },
  { name: '0220_meal_pantry.sql', sql: m0220 },
  { name: '0221_stay_links.sql', sql: m0221 },
];
