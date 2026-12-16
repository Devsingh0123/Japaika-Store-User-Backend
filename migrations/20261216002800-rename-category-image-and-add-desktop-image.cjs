'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.renameColumn('categories', 'image_url', 'mobile_image_url');
    await queryInterface.renameColumn('categories', 'image_public_id', 'mobile_image_public_id');

    await queryInterface.addColumn('categories', 'desktop_image_url', {
      type: Sequelize.STRING(500),
      allowNull: true,
      defaultValue: null,
      after: 'mobile_image_public_id',
    });

    await queryInterface.addColumn('categories', 'desktop_image_public_id', {
      type: Sequelize.STRING(255),
      allowNull: true,
      defaultValue: null,
      after: 'desktop_image_url',
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('categories', 'desktop_image_public_id');
    await queryInterface.removeColumn('categories', 'desktop_image_url');
    await queryInterface.renameColumn('categories', 'mobile_image_public_id', 'image_public_id');
    await queryInterface.renameColumn('categories', 'mobile_image_url', 'image_url');
  },
};
