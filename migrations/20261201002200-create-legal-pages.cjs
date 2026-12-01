'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'legal_pages',
      {
        id: {
          type: Sequelize.CHAR(36),
          primaryKey: true,
          allowNull: false,
        },
        title: {
          type: Sequelize.STRING(160),
          allowNull: false,
        },
        slug: {
          type: Sequelize.STRING(160),
          allowNull: false,
        },
        summary: {
          type: Sequelize.STRING(320),
          allowNull: true,
          defaultValue: null,
        },
        content: {
          type: Sequelize.TEXT('medium'),
          allowNull: false,
        },
        status: {
          type: Sequelize.ENUM('draft', 'published'),
          allowNull: false,
          defaultValue: 'draft',
        },
        show_in_footer: {
          type: Sequelize.BOOLEAN,
          allowNull: false,
          defaultValue: true,
        },
        sort_order: {
          type: Sequelize.INTEGER,
          allowNull: false,
          defaultValue: 0,
        },
        seo_title: {
          type: Sequelize.STRING(160),
          allowNull: true,
          defaultValue: null,
        },
        seo_description: {
          type: Sequelize.STRING(320),
          allowNull: true,
          defaultValue: null,
        },
        published_at: {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: null,
        },
        created_by_admin_id: {
          type: Sequelize.CHAR(36),
          allowNull: true,
          defaultValue: null,
          references: {
            model: 'admins',
            key: 'id',
          },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        updated_by_admin_id: {
          type: Sequelize.CHAR(36),
          allowNull: true,
          defaultValue: null,
          references: {
            model: 'admins',
            key: 'id',
          },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        created_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.fn('NOW'),
        },
        updated_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.fn('NOW'),
        },
        deleted_at: {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: null,
        },
      },
      {
        charset: 'utf8mb4',
        collate: 'utf8mb4_unicode_ci',
        engine: 'InnoDB',
      }
    );

    await queryInterface.addIndex('legal_pages', ['slug'], {
      unique: true,
      name: 'uq_legal_pages_slug',
    });

    await queryInterface.addIndex('legal_pages', ['status', 'show_in_footer', 'sort_order'], {
      name: 'idx_legal_pages_status_footer_sort',
    });

    await queryInterface.addIndex('legal_pages', ['published_at'], {
      name: 'idx_legal_pages_published_at',
    });

    await queryInterface.addIndex('legal_pages', ['created_by_admin_id'], {
      name: 'idx_legal_pages_created_by_admin_id',
    });

    await queryInterface.addIndex('legal_pages', ['updated_by_admin_id'], {
      name: 'idx_legal_pages_updated_by_admin_id',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('legal_pages');
  },
};
