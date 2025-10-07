const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'data', 'embyconnect.db');
const db = new Database(dbPath);

try {
  // Clear all sync jobs
  const deleteJobs = db.prepare('DELETE FROM sync_jobs');
  const jobsResult = deleteJobs.run();
  console.log(`Deleted ${jobsResult.changes} sync jobs`);

  // Clear all synced content
  const deleteContent = db.prepare('DELETE FROM synced_content');
  const contentResult = deleteContent.run();
  console.log(`Deleted ${contentResult.changes} content entries`);

  // Vacuum to optimize database
  db.exec('VACUUM');
  console.log('Database vacuumed and optimized');

  console.log('\n✅ Database cleared successfully!');
} catch (error) {
  console.error('Error clearing database:', error);
} finally {
  db.close();
}