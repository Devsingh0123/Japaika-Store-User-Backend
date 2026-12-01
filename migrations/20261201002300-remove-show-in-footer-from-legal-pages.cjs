'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.removeIndex('legal_pages', 'idx_legal_pages_status_footer_sort');
    await queryInterface.removeColumn('legal_pages', 'show_in_footer');
    await queryInterface.addIndex('legal_pages', ['status', 'sort_order'], {
      name: 'idx_legal_pages_status_sort',
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeIndex('legal_pages', 'idx_legal_pages_status_sort');
    await queryInterface.addColumn('legal_pages', 'show_in_footer', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: true,
      after: 'status',
    });
    await queryInterface.addIndex('legal_pages', ['status', 'show_in_footer', 'sort_order'], {
      name: 'idx_legal_pages_status_footer_sort',
    });
  },
};
