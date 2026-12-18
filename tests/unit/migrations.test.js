import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DataTypes, fn } from 'sequelize';
import {
  User,
  UserOtp,
  UserRefreshToken,
  Category,
  Product,
  ProductCategory,
  ProductVariant,
  ProductMedia,
  Banner,
  UserAddress,
  PostalCode,
  Coupon,
  ShippingSetting,
  Order,
  OrderItem,
  LegalPage,
  Faq,
  Review,
} from '../../models/index.js';

const require = createRequire(import.meta.url);
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(currentDir, '../../migrations');

const EXPECTED_MIGRATION_FILES = [
  '20261119000100-create-users.cjs',
  '20261119000200-create-user-otps.cjs',
  '20261119000300-create-user-refresh-tokens.cjs',
  '20261119000400-create-admins.cjs',
  '20261119000500-create-admin-refresh-tokens.cjs',
  '20261119000600-create-categories.cjs',
  '20261123000700-create-products.cjs',
  '20261123000800-create-product-variants.cjs',
  '20261123000900-create-product-images.cjs',
  '20261123001000-migrate-product-images-to-product-media.cjs',
  '20261124001100-create-banners.cjs',
  '20261125001200-replace-variant-price-columns-with-prices-json.cjs',
  '20261126001300-create-user-addresses.cjs',
  '20261126001400-create-postal-codes.cjs',
  '20261126001500-create-coupons.cjs',
  '20261127001600-create-shipping-settings.cjs',
  '20261127001700-create-orders.cjs',
  '20261127001800-create-order-items.cjs',
  '20261127001900-add-invoice-numbering.cjs',
  '20261130002000-update-admins-roles-and-add-permissions-json.cjs',
  '20261201002100-add-user-blocking-metadata.cjs',
  '20261201002200-create-legal-pages.cjs',
  '20261201002300-remove-show-in-footer-from-legal-pages.cjs',
  '20261201002400-create-faqs.cjs',
  '20261202002500-add-is-best-seller-to-products.cjs',
  '20261204002600-replace-gst-rate-with-taxes-json.cjs',
  '20261208002700-create-reviews.cjs',
  '20261216002800-rename-category-image-and-add-desktop-image.cjs',
  '20261216002900-replace-product-content-fields-with-sections-json.cjs',
  '20261216003000-remove-specifications-from-products.cjs',
  '20261217003100-create-product-categories-and-drop-product-category-id.cjs',
];

function createSpyQueryInterface() {
  const activeTables = new Map();
  const indexes = [];
  const droppedTables = [];
  const queries = [];
  const bulkInserts = [];

  return {
    activeTables,
    indexes,
    droppedTables,
    queries,
    bulkInserts,
    sequelize: {
      async query(sql) {
        queries.push(sql);
        return [[]];
      },
    },
    async removeConstraint() {},
    async createTable(tableName, columns, options) {
      activeTables.set(tableName, { columns: { ...columns }, options });
    },
    async addColumn(tableName, columnName, attribute) {
      const table = activeTables.get(tableName);
      assert.ok(table, `Cannot addColumn ${columnName} to missing table ${tableName}`);
      table.columns[columnName] = attribute;
    },
    async changeColumn(tableName, columnName, attribute) {
      const table = activeTables.get(tableName);
      assert.ok(table, `Cannot changeColumn ${columnName} on missing table ${tableName}`);
      table.columns[columnName] = attribute;
    },
    async renameColumn(tableName, oldColumnName, newColumnName) {
      const table = activeTables.get(tableName);
      assert.ok(table, `Cannot renameColumn ${oldColumnName} on missing table ${tableName}`);
      assert.ok(
        table.columns[oldColumnName],
        `Cannot rename missing column ${oldColumnName} on ${tableName}`
      );
      table.columns[newColumnName] = table.columns[oldColumnName];
      delete table.columns[oldColumnName];
    },
    async removeColumn(tableName, columnName) {
      const table = activeTables.get(tableName);
      assert.ok(table, `Cannot removeColumn ${columnName} from missing table ${tableName}`);
      delete table.columns[columnName];
    },
    async addIndex(tableName, fields, options) {
      indexes.push({ tableName, fields, options });
    },
    async removeIndex(tableName, indexName) {
      const idx = indexes.findIndex(
        (item) => item.tableName === tableName && item.options?.name === indexName
      );
      if (idx >= 0) indexes.splice(idx, 1);
    },
    async bulkInsert(tableName, records) {
      bulkInserts.push({ tableName, records });
    },
    async dropTable(tableName) {
      activeTables.delete(tableName);
      droppedTables.push(tableName);
    },
  };
}

describe('Shared Sequelize migrations compatibility (all 31 migrations / 21 active tables)', () => {
  it('loads all 31 migrations in deterministic dependency order', () => {
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.cjs'))
      .sort();

    assert.deepEqual(files, EXPECTED_MIGRATION_FILES);
  });

  it('migrates all 21 active tables (including product_categories, reviews, products.sections, products.taxes, products.is_best_seller, single-table faqs, legal_pages, and 3-role admins) and rolls back cleanly', async () => {
    const qi = createSpyQueryInterface();
    const SequelizeStub = { ...DataTypes, fn };

    for (const file of EXPECTED_MIGRATION_FILES) {
      const migration = require(path.join(migrationsDir, file));
      assert.equal(typeof migration.up, 'function');
      assert.equal(typeof migration.down, 'function');
      await migration.up(qi, SequelizeStub);
    }

    assert.deepEqual([...qi.activeTables.keys()], [
      'users',
      'user_otps',
      'user_refresh_tokens',
      'admins',
      'admin_refresh_tokens',
      'categories',
      'products',
      'product_variants',
      'product_media',
      'banners',
      'user_addresses',
      'postal_codes',
      'coupons',
      'shipping_settings',
      'orders',
      'order_items',
      'invoice_sequences',
      'legal_pages',
      'faqs',
      'reviews',
      'product_categories',
    ]);

    // Verify InnoDB + utf8mb4 across all 21 active tables (UUID v4 PK on entity tables; FY natural PK on invoice_sequences; composite PK on product_categories)
    for (const [tableName, { columns, options }] of qi.activeTables.entries()) {
      assert.equal(options.engine, 'InnoDB', `${tableName} must use InnoDB`);
      assert.equal(options.charset, 'utf8mb4', `${tableName} must use utf8mb4`);
      assert.equal(
        options.collate,
        'utf8mb4_unicode_ci',
        `${tableName} must use utf8mb4_unicode_ci`
      );
      if (tableName === 'invoice_sequences') {
        assert.equal(columns.financial_year.primaryKey, true);
        assert.equal(columns.last_number.allowNull, false);
      } else if (tableName === 'product_categories') {
        assert.equal(columns.product_id.primaryKey, true);
        assert.equal(columns.product_id.allowNull, false);
        assert.equal(columns.product_id.type.key, 'CHAR');
        assert.equal(columns.product_id.type._length, 36);
        assert.equal(columns.category_id.primaryKey, true);
        assert.equal(columns.category_id.allowNull, false);
        assert.equal(columns.category_id.type.key, 'CHAR');
        assert.equal(columns.category_id.type._length, 36);
      } else {
        assert.equal(columns.id.primaryKey, true, `${tableName}.id must be primaryKey`);
        assert.equal(columns.id.allowNull, false, `${tableName}.id must be NOT NULL`);
        assert.equal(columns.id.type.key, 'CHAR', `${tableName}.id must be CHAR(36)`);
        assert.equal(columns.id.type._length, 36, `${tableName}.id length must be 36`);
      }
    }

    // Verify shipping_settings default seeded rows for IN (INR) and US (USD)
    assert.equal(qi.bulkInserts.length, 1);
    assert.equal(qi.bulkInserts[0].tableName, 'shipping_settings');
    assert.deepEqual(
      qi.bulkInserts[0].records.map((r) => ({ country: r.country, currency: r.currency })),
      [
        { country: 'IN', currency: 'INR' },
        { country: 'US', currency: 'USD' },
      ]
    );

    // Verify orders columns (independent invoice_number/invoice_issued_at, no payment_expires_at, ON DELETE RESTRICT on user_id)
    const orders = qi.activeTables.get('orders').columns;
    assert.equal(orders.payment_expires_at, undefined);
    assert.ok(orders.invoice_number);
    assert.ok(orders.invoice_issued_at);
    assert.ok(
      qi.indexes.some(
        (idx) =>
          idx.tableName === 'orders' &&
          idx.options?.name === 'uq_orders_invoice_number' &&
          idx.options?.unique === true
      )
    );
    assert.deepEqual(orders.user_id.references, { model: 'users', key: 'id' });
    assert.equal(orders.user_id.onDelete, 'RESTRICT');
    assert.deepEqual(orders.cancelled_by.type.values, ['customer', 'admin']);

    // Verify admins 3-role ENUM & permissions JSON column (stored directly on admins)
    const admins = qi.activeTables.get('admins').columns;
    assert.deepEqual(admins.role.type.values, ['super_admin', 'admin', 'employee']);
    assert.equal(admins.role.defaultValue, 'employee');
    assert.equal(admins.permissions.type.key, 'JSON');
    assert.equal(admins.permissions.allowNull, false);
    assert.ok(
      qi.queries.some((sql) => sql.includes("UPDATE admins SET permissions = '[]'")),
      'Migration must initialize existing admins.permissions to []'
    );

    // Verify users blocking metadata columns, FK, and index
    const users = qi.activeTables.get('users').columns;
    assert.ok(users.blocked_reason);
    assert.equal(users.blocked_reason.allowNull, true);
    assert.ok(users.blocked_at);
    assert.equal(users.blocked_at.allowNull, true);
    assert.ok(users.blocked_by_admin_id);
    assert.equal(users.blocked_by_admin_id.allowNull, true);
    assert.deepEqual(users.blocked_by_admin_id.references, { model: 'admins', key: 'id' });
    assert.equal(users.blocked_by_admin_id.onUpdate, 'CASCADE');
    assert.equal(users.blocked_by_admin_id.onDelete, 'SET NULL');
    assert.ok(
      qi.indexes.some(
        (idx) =>
          idx.tableName === 'users' &&
          idx.options?.name === 'idx_users_blocked_by_admin_id'
      )
    );

    // Verify legal_pages schema (show_in_footer removed), status ENUM, admin FKs, and indexes
    const legalPages = qi.activeTables.get('legal_pages').columns;
    assert.equal(legalPages.title.allowNull, false);
    assert.equal(legalPages.slug.allowNull, false);
    assert.equal(legalPages.content.type.key, 'TEXT');
    assert.equal(legalPages.content.type._length, 'medium');
    assert.deepEqual(legalPages.status.type.values, ['draft', 'published']);
    assert.equal(legalPages.status.defaultValue, 'draft');
    assert.equal(legalPages.show_in_footer, undefined);
    assert.equal(legalPages.sort_order.defaultValue, 0);
    assert.deepEqual(legalPages.created_by_admin_id.references, { model: 'admins', key: 'id' });
    assert.equal(legalPages.created_by_admin_id.onUpdate, 'CASCADE');
    assert.equal(legalPages.created_by_admin_id.onDelete, 'SET NULL');
    assert.deepEqual(legalPages.updated_by_admin_id.references, { model: 'admins', key: 'id' });
    assert.equal(legalPages.updated_by_admin_id.onUpdate, 'CASCADE');
    assert.equal(legalPages.updated_by_admin_id.onDelete, 'SET NULL');
    assert.ok(legalPages.deleted_at);
    assert.ok(
      qi.indexes.some(
        (idx) =>
          idx.tableName === 'legal_pages' &&
          idx.options?.name === 'uq_legal_pages_slug' &&
          idx.options?.unique === true
      )
    );
    assert.equal(
      qi.indexes.some(
        (idx) =>
          idx.tableName === 'legal_pages' &&
          idx.options?.name === 'idx_legal_pages_status_footer_sort'
      ),
      false
    );
    for (const indexName of [
      'idx_legal_pages_status_sort',
      'idx_legal_pages_published_at',
      'idx_legal_pages_created_by_admin_id',
      'idx_legal_pages_updated_by_admin_id',
    ]) {
      assert.ok(
        qi.indexes.some(
          (idx) => idx.tableName === 'legal_pages' && idx.options?.name === indexName
        ),
        `Expected index ${indexName} on legal_pages`
      );
    }

    // Verify single-table faqs schema, status ENUM, admin FKs, and indexes (no faq_categories table)
    assert.equal(qi.activeTables.has('faq_categories'), false);
    const faqs = qi.activeTables.get('faqs').columns;
    assert.equal(faqs.category.allowNull, true);
    assert.equal(faqs.category.defaultValue, null);
    assert.equal(faqs.question.allowNull, false);
    assert.equal(faqs.answer.allowNull, false);
    assert.equal(faqs.answer.type.key, 'TEXT');
    assert.deepEqual(faqs.status.type.values, ['draft', 'published']);
    assert.equal(faqs.status.defaultValue, 'draft');
    assert.equal(faqs.sort_order.defaultValue, 0);
    assert.equal(faqs.published_at.allowNull, true);
    assert.deepEqual(faqs.created_by_admin_id.references, { model: 'admins', key: 'id' });
    assert.equal(faqs.created_by_admin_id.onUpdate, 'CASCADE');
    assert.equal(faqs.created_by_admin_id.onDelete, 'SET NULL');
    assert.deepEqual(faqs.updated_by_admin_id.references, { model: 'admins', key: 'id' });
    assert.equal(faqs.updated_by_admin_id.onUpdate, 'CASCADE');
    assert.equal(faqs.updated_by_admin_id.onDelete, 'SET NULL');
    assert.ok(faqs.deleted_at);
    for (const indexName of [
      'idx_faqs_status_sort',
      'idx_faqs_status_category_sort',
      'idx_faqs_published_at',
      'idx_faqs_created_by_admin_id',
      'idx_faqs_updated_by_admin_id',
    ]) {
      assert.ok(
        qi.indexes.some(
          (idx) => idx.tableName === 'faqs' && idx.options?.name === indexName
        ),
        `Expected index ${indexName} on faqs`
      );
    }

    // Verify categories dual image columns (legacy image_url/image_public_id renamed in-place + desktop banner columns added)
    const categories = qi.activeTables.get('categories').columns;
    assert.equal(categories.image_url, undefined);
    assert.equal(categories.image_public_id, undefined);
    assert.ok(categories.mobile_image_url);
    assert.equal(categories.mobile_image_url.allowNull, true);
    assert.ok(categories.mobile_image_public_id);
    assert.equal(categories.mobile_image_public_id.allowNull, true);
    assert.ok(categories.desktop_image_url);
    assert.equal(categories.desktop_image_url.allowNull, true);
    assert.equal(categories.desktop_image_url.defaultValue, null);
    assert.ok(categories.desktop_image_public_id);
    assert.equal(categories.desktop_image_public_id.allowNull, true);
    assert.equal(categories.desktop_image_public_id.defaultValue, null);

    // Verify products.category_id moved into product_categories join table (many-to-many with is_primary)
    const products = qi.activeTables.get('products').columns;
    assert.equal(products.category_id, undefined);
    const productCategories = qi.activeTables.get('product_categories').columns;
    assert.deepEqual(productCategories.product_id.references, { model: 'products', key: 'id' });
    assert.equal(productCategories.product_id.onDelete, 'CASCADE');
    assert.deepEqual(productCategories.category_id.references, { model: 'categories', key: 'id' });
    assert.equal(productCategories.category_id.onDelete, 'RESTRICT');
    assert.equal(productCategories.is_primary.allowNull, false);
    assert.equal(productCategories.is_primary.defaultValue, false);
    assert.ok(
      qi.queries.some((sql) => sql.includes('INSERT INTO product_categories')),
      'Migration must backfill existing products.category_id rows into product_categories'
    );
    for (const indexName of [
      'idx_product_categories_category_product',
      'idx_product_categories_product_primary',
    ]) {
      assert.ok(
        qi.indexes.some(
          (idx) => idx.tableName === 'product_categories' && idx.options?.name === indexName
        ),
        `Expected index ${indexName} on product_categories`
      );
    }

    // Verify products.sections JSON (legacy prose columns & specifications dropped, short_description kept),
    // products.is_best_seller, products.taxes JSON (gst_rate replaced, hsn_code kept), and order_items snapshot columns
    assert.ok(products.short_description);
    assert.ok(products.sections);
    assert.equal(products.sections.type.key, 'JSON');
    assert.equal(products.sections.allowNull, false);
    assert.equal(products.specifications, undefined);
    assert.equal(products.description, undefined);
    assert.equal(products.traditional_significance, undefined);
    assert.equal(products.wearing_instructions, undefined);
    assert.equal(products.care_instructions, undefined);
    assert.ok(
      qi.queries.some((sql) => sql.includes('UPDATE products SET sections = JSON_ARRAY()')),
      'Migration must initialize existing products.sections to []'
    );
    assert.ok(products.is_best_seller);
    assert.equal(products.is_best_seller.allowNull, false);
    assert.equal(products.is_best_seller.defaultValue, false);
    assert.equal(products.gst_rate, undefined);
    assert.ok(products.taxes);
    assert.equal(products.taxes.type.key, 'JSON');
    assert.equal(products.taxes.allowNull, false);
    assert.ok(products.hsn_code);
    assert.ok(
      qi.indexes.some(
        (idx) =>
          idx.tableName === 'products' &&
          idx.options?.name === 'idx_products_is_best_seller'
      )
    );

    // Verify order_items FK to orders uses RESTRICT (orders & items are permanently preserved)
    const orderItems = qi.activeTables.get('order_items').columns;
    assert.equal(orderItems.gst_rate, undefined);
    assert.ok(orderItems.tax_label);
    assert.equal(orderItems.tax_label.allowNull, false);
    assert.ok(orderItems.tax_rate);
    assert.equal(orderItems.tax_rate.allowNull, false);
    assert.ok(orderItems.hsn_code);
    assert.deepEqual(orderItems.order_id.references, { model: 'orders', key: 'id' });
    assert.equal(orderItems.order_id.onDelete, 'RESTRICT');

    // Verify reviews schema, enums, FKs, unique constraint, and moderation/query indexes
    const reviews = qi.activeTables.get('reviews').columns;
    assert.deepEqual(reviews.product_id.references, { model: 'products', key: 'id' });
    assert.equal(reviews.product_id.onDelete, 'CASCADE');
    assert.deepEqual(reviews.user_id.references, { model: 'users', key: 'id' });
    assert.equal(reviews.user_id.allowNull, true);
    assert.equal(reviews.user_id.onDelete, 'SET NULL');
    assert.deepEqual(reviews.order_id.references, { model: 'orders', key: 'id' });
    assert.equal(reviews.order_id.allowNull, true);
    assert.deepEqual(reviews.source.type.values, ['customer', 'admin']);
    assert.equal(reviews.source.defaultValue, 'customer');
    assert.deepEqual(reviews.status.type.values, ['pending', 'approved', 'rejected']);
    assert.equal(reviews.status.defaultValue, 'pending');
    assert.equal(reviews.images.type.key, 'JSON');
    assert.equal(reviews.is_verified_purchase.defaultValue, false);
    assert.ok(
      qi.indexes.some(
        (idx) =>
          idx.tableName === 'reviews' &&
          idx.options?.name === 'uq_reviews_product_user' &&
          idx.options?.unique === true
      )
    );
    for (const indexName of [
      'idx_reviews_product_status_created',
      'idx_reviews_status_created',
      'idx_reviews_user_created',
      'idx_reviews_order_id',
      'idx_reviews_rating',
      'idx_reviews_moderated_by_admin_id',
      'idx_reviews_created_by_admin_id',
      'idx_reviews_updated_by_admin_id',
    ]) {
      assert.ok(
        qi.indexes.some(
          (idx) => idx.tableName === 'reviews' && idx.options?.name === indexName
        ),
        `Expected index ${indexName} on reviews`
      );
    }

    // Verify user-backend Sequelize models align with migrated columns
    const modelTablePairs = [
      [User, 'users'],
      [UserOtp, 'user_otps'],
      [UserRefreshToken, 'user_refresh_tokens'],
      [Category, 'categories'],
      [Product, 'products'],
      [ProductCategory, 'product_categories'],
      [ProductVariant, 'product_variants'],
      [ProductMedia, 'product_media'],
      [Banner, 'banners'],
      [UserAddress, 'user_addresses'],
      [PostalCode, 'postal_codes'],
      [Coupon, 'coupons'],
      [ShippingSetting, 'shipping_settings'],
      [Order, 'orders'],
      [OrderItem, 'order_items'],
      [LegalPage, 'legal_pages'],
      [Faq, 'faqs'],
      [Review, 'reviews'],
    ];
    for (const [model, tableName] of modelTablePairs) {
      const migratedCols = new Set(Object.keys(qi.activeTables.get(tableName).columns));
      for (const attr of Object.values(model.rawAttributes)) {
        assert.ok(
          migratedCols.has(attr.field),
          `Model ${model.name} field "${attr.field}" missing from migration ${tableName}`
        );
      }
    }

    // Verify reverse down() order restores columns/tables and drops all tables cleanly
    for (const file of [...EXPECTED_MIGRATION_FILES].reverse()) {
      const migration = require(path.join(migrationsDir, file));
      await migration.down(qi, SequelizeStub);
    }

    assert.equal(qi.activeTables.size, 0);
  });
});
