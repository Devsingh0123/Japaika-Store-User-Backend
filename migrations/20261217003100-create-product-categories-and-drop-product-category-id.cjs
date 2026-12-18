'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'product_categories',
      {
        product_id: {
          type: Sequelize.CHAR(36),
          primaryKey: true,
          allowNull: false,
          references: {
            model: 'products',
            key: 'id',
          },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        category_id: {
          type: Sequelize.CHAR(36),
          primaryKey: true,
          allowNull: false,
          references: {
            model: 'categories',
            key: 'id',
          },
          onUpdate: 'CASCADE',
          onDelete: 'RESTRICT',
        },
        is_primary: {
          type: Sequelize.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        },
        created_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.fn('NOW'),
        },
      },
      {
        charset: 'utf8mb4',
        collate: 'utf8mb4_unicode_ci',
        engine: 'InnoDB',
      }
    );

    await queryInterface.addIndex('product_categories', ['category_id', 'product_id'], {
      name: 'idx_product_categories_category_product',
    });

    await queryInterface.addIndex('product_categories', ['product_id', 'is_primary'], {
      name: 'idx_product_categories_product_primary',
    });

    await queryInterface.sequelize.query(
      `INSERT INTO product_categories (product_id, category_id, is_primary, created_at)
       SELECT id, category_id, 1, COALESCE(created_at, NOW())
       FROM products
       WHERE category_id IS NOT NULL`
    );

    const fkResult = await queryInterface.sequelize.query(
      `SELECT CONSTRAINT_NAME
       FROM information_schema.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'products'
         AND COLUMN_NAME = 'category_id'
         AND REFERENCED_TABLE_NAME IS NOT NULL`
    );

    const fkRows = Array.isArray(fkResult) && Array.isArray(fkResult[0]) ? fkResult[0] : [];
    for (const row of fkRows) {
      if (row?.CONSTRAINT_NAME) {
        await queryInterface.removeConstraint('products', row.CONSTRAINT_NAME);
      }
    }

    await queryInterface.removeIndex('products', 'idx_products_category_id');
    await queryInterface.removeColumn('products', 'category_id');
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.addColumn('products', 'category_id', {
      type: Sequelize.CHAR(36),
      allowNull: true,
      defaultValue: null,
      references: {
        model: 'categories',
        key: 'id',
      },
      onUpdate: 'CASCADE',
      onDelete: 'RESTRICT',
      after: 'id',
    });

    await queryInterface.addIndex('products', ['category_id'], {
      name: 'idx_products_category_id',
    });

    await queryInterface.sequelize.query(
      `UPDATE products p
       INNER JOIN (
         SELECT product_id,
                SUBSTRING_INDEX(GROUP_CONCAT(category_id ORDER BY is_primary DESC, created_at ASC), ',', 1) AS primary_category_id
         FROM product_categories
         GROUP BY product_id
       ) pc ON pc.product_id = p.id
       SET p.category_id = pc.primary_category_id`
    );

    await queryInterface.dropTable('product_categories');
  },
};
