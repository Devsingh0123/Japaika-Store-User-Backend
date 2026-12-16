'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('products', 'sections', {
      type: Sequelize.JSON,
      allowNull: true,
      after: 'short_description',
    });

    await queryInterface.sequelize.query(
      'UPDATE products SET sections = JSON_ARRAY() WHERE sections IS NULL'
    );

    await queryInterface.changeColumn('products', 'sections', {
      type: Sequelize.JSON,
      allowNull: false,
    });

    await queryInterface.removeColumn('products', 'description');
    await queryInterface.removeColumn('products', 'traditional_significance');
    await queryInterface.removeColumn('products', 'wearing_instructions');
    await queryInterface.removeColumn('products', 'care_instructions');
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.addColumn('products', 'description', {
      type: Sequelize.TEXT,
      allowNull: true,
      defaultValue: null,
      after: 'short_description',
    });

    await queryInterface.addColumn('products', 'traditional_significance', {
      type: Sequelize.TEXT,
      allowNull: true,
      defaultValue: null,
      after: 'description',
    });

    await queryInterface.addColumn('products', 'wearing_instructions', {
      type: Sequelize.TEXT,
      allowNull: true,
      defaultValue: null,
      after: 'traditional_significance',
    });

    await queryInterface.addColumn('products', 'care_instructions', {
      type: Sequelize.TEXT,
      allowNull: true,
      defaultValue: null,
      after: 'wearing_instructions',
    });

    await queryInterface.removeColumn('products', 'sections');
  },
};
