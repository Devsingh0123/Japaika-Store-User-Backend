const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });

const baseConfig = {
  username: process.env.DB_USER,
  password: process.env.DB_PASSWORD ?? '',
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  dialect: 'mysql',
  timezone: '+00:00',
  migrationStorageTableName: 'sequelize_meta',
  define: {
    underscored: true,
    charset: 'utf8mb4',
    collate: 'utf8mb4_unicode_ci',
  },
};

module.exports = {
  development: {
    ...baseConfig,
    database: process.env.DB_NAME,
  },
  test: {
    ...baseConfig,
    database: process.env.DB_NAME,
  },
  production: {
    ...baseConfig,
    database: process.env.DB_NAME,
    logging: false,
  },
};
