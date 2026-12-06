-- Year archive: year-based pages filter on when a service was entered, and the current
-- year also pulls in unfinished services from earlier years by status.
CREATE INDEX IF NOT EXISTS idx_service_entries_created_at ON service_entries (created_at);
CREATE INDEX IF NOT EXISTS idx_service_tracking_status ON service_tracking (status);
CREATE INDEX IF NOT EXISTS idx_service_tracking_service_entry_id ON service_tracking (service_entry_id);
