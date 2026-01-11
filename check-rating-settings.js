// Quick diagnostic script to check rating settings
const { Pool } = require('pg');

async function checkSettings() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    console.log('Checking rating settings in database...\n');

    const result = await pool.query(`
      SELECT key, value, type, category
      FROM bot_settings
      WHERE key LIKE '%rating%' OR key = 'media_ratings_enabled'
      ORDER BY key
    `);

    if (result.rows.length === 0) {
      console.log('❌ NO RATING SETTINGS FOUND!');
      console.log('The migration may not have run yet.');
      console.log('Run: npm run migrate');
    } else {
      console.log('✅ Found rating settings:\n');
      result.rows.forEach(row => {
        console.log(`${row.key}:`);
        console.log(`  Value: ${row.value}`);
        console.log(`  Type: ${row.type}`);
        console.log(`  Category: ${row.category}`);
        console.log('');
      });
    }

    await pool.end();
  } catch (error) {
    console.error('Error:', error.message);
    await pool.end();
    process.exit(1);
  }
}

checkSettings();
