'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. Replace products.gst_rate with country-keyed products.taxes JSON (preserve hsn_code)
    await queryInterface.addColumn('products', 'taxes', {
      type: Sequelize.JSON,
      allowNull: true,
      after: 'variant_options',
    });

    await queryInterface.sequelize.query(
      `UPDATE products
       SET taxes = JSON_OBJECT(
         'IN', JSON_OBJECT('label', 'GST', 'rate', CAST(COALESCE(gst_rate, 0) AS DOUBLE)),
         'US', JSON_OBJECT('label', 'Tax', 'rate', 0)
       )
       WHERE taxes IS NULL`
    );

    await queryInterface.changeColumn('products', 'taxes', {
      type: Sequelize.JSON,
      allowNull: false,
    });

    await queryInterface.removeColumn('products', 'gst_rate');

    // 2. Replace order_items.gst_rate with tax_label + tax_rate snapshot columns (preserve hsn_code & tax_amount)
    await queryInterface.addColumn('order_items', 'tax_label', {
      type: Sequelize.STRING(32),
      allowNull: false,
      defaultValue: 'Tax',
      after: 'hsn_code',
    });

    await queryInterface.addColumn('order_items', 'tax_rate', {
      type: Sequelize.DECIMAL(5, 2),
      allowNull: false,
      defaultValue: 0.0,
      after: 'tax_label',
    });

    await queryInterface.sequelize.query(
      `UPDATE order_items oi
       INNER JOIN orders o ON o.id = oi.order_id
       SET
         oi.tax_label = CASE WHEN UPPER(COALESCE(o.country, '')) = 'IN' THEN 'GST' ELSE 'Tax' END,
         oi.tax_rate = CASE
           WHEN UPPER(COALESCE(o.country, '')) = 'IN' OR COALESCE(oi.tax_amount, 0) > 0
             THEN COALESCE(oi.gst_rate, 0.00)
           ELSE 0.00
         END`
    );

    await queryInterface.removeColumn('order_items', 'gst_rate');
  },

  async down(queryInterface, Sequelize) {
    // Restore order_items.gst_rate from tax_rate
    await queryInterface.addColumn('order_items', 'gst_rate', {
      type: Sequelize.DECIMAL(5, 2),
      allowNull: false,
      defaultValue: 0.0,
      after: 'hsn_code',
    });

    await queryInterface.sequelize.query(
      `UPDATE order_items
       SET gst_rate = COALESCE(tax_rate, 0.00)`
    );

    await queryInterface.removeColumn('order_items', 'tax_rate');
    await queryInterface.removeColumn('order_items', 'tax_label');

    // Restore products.gst_rate from $.IN.rate inside products.taxes
    await queryInterface.addColumn('products', 'gst_rate', {
      type: Sequelize.DECIMAL(5, 2),
      allowNull: false,
      defaultValue: 0.0,
      after: 'variant_options',
    });

    await queryInterface.sequelize.query(
      `UPDATE products
       SET gst_rate = COALESCE(
         CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(taxes, '$.IN.rate')), 'null') AS DECIMAL(5, 2)),
         0.00
       )`
    );

    await queryInterface.removeColumn('products', 'taxes');
  },
};
