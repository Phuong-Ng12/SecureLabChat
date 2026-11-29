// Messages older than this are no longer shown (and are deleted by the cleanup)
const RETENTION_HOURS = 72;

// The oldest timestamp that is still kept, as UTC ISO text. Message timestamps are stored
// the same way, so the database can compare them as plain text.
function retentionCutoff(now = Date.now(), hours = RETENTION_HOURS) {
    return new Date(now - hours * 60 * 60 * 1000).toISOString();
}

module.exports = { RETENTION_HOURS, retentionCutoff };