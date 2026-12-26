const { runDueJobSources, expireJobs, sendLastDateReminders } = require('./jobsService');

const startJobsScheduler = (io) => {
    let feedRunActive = false;
    let expiryRunActive = false;
    let reminderRunActive = false;

    const runFeeds = async () => {
        if (feedRunActive) return;
        feedRunActive = true;
        try {
            await runDueJobSources();
        } catch (error) {
            console.error('[MB Mitra Jobs RSS scheduler]', error);
        } finally {
            feedRunActive = false;
        }
    };

    const runExpiry = async () => {
        if (expiryRunActive) return;
        expiryRunActive = true;
        try {
            await expireJobs();
        } catch (error) {
            console.error('[MB Mitra Jobs expiry scheduler]', error);
        } finally {
            expiryRunActive = false;
        }
    };

    const runReminders = async () => {
        if (reminderRunActive) return;
        reminderRunActive = true;
        try {
            await sendLastDateReminders(io);
        } catch (error) {
            console.error('[MB Mitra Jobs notification scheduler]', error);
        } finally {
            reminderRunActive = false;
        }
    };

    void runFeeds();
    void runExpiry();
    void runReminders();

    const feedTimer = setInterval(runFeeds, 60 * 1000);
    const expiryTimer = setInterval(runExpiry, 15 * 60 * 1000);
    const reminderTimer = setInterval(runReminders, 15 * 60 * 1000);
    feedTimer.unref();
    expiryTimer.unref();
    reminderTimer.unref();

    return () => {
        clearInterval(feedTimer);
        clearInterval(expiryTimer);
        clearInterval(reminderTimer);
    };
};

module.exports = startJobsScheduler;
