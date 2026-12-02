'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('products', 'is_best_seller', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      after: 'is_featured',
    });

    await queryInterface.addIndex('products', ['is_best_seller'], {
      name: 'idx_products_is_best_seller',
    });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('products', 'idx_products_is_best_seller');
    await queryInterface.removeColumn('products', 'is_best_seller');
  },
};
