'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.removeColumn('products', 'specifications');
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.addColumn('products', 'specifications', {
      type: Sequelize.JSON,
      allowNull: true,
      defaultValue: null,
      after: 'sections',
    });
  },
};
