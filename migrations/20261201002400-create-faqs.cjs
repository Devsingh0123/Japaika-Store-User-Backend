'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'faqs',
      {
        id: {
          type: Sequelize.CHAR(36),
          primaryKey: true,
          allowNull: false,
        },
        category: {
          type: Sequelize.STRING(100),
          allowNull: true,
          defaultValue: null,
        },
        question: {
          type: Sequelize.STRING(300),
          allowNull: false,
        },
        answer: {
          type: Sequelize.TEXT,
          allowNull: false,
        },
        status: {
          type: Sequelize.ENUM('draft', 'published'),
          allowNull: false,
          defaultValue: 'draft',
        },
        sort_order: {
          type: Sequelize.INTEGER,
          allowNull: false,
          defaultValue: 0,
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

    await queryInterface.addIndex('faqs', ['status', 'sort_order'], {
      name: 'idx_faqs_status_sort',
    });

    await queryInterface.addIndex('faqs', ['status', 'category', 'sort_order'], {
      name: 'idx_faqs_status_category_sort',
    });

    await queryInterface.addIndex('faqs', ['published_at'], {
      name: 'idx_faqs_published_at',
    });

    await queryInterface.addIndex('faqs', ['created_by_admin_id'], {
      name: 'idx_faqs_created_by_admin_id',
    });

    await queryInterface.addIndex('faqs', ['updated_by_admin_id'], {
      name: 'idx_faqs_updated_by_admin_id',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('faqs');
  },
};
