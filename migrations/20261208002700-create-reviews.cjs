'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'reviews',
      {
        id: {
          type: Sequelize.CHAR(36),
          primaryKey: true,
          allowNull: false,
        },
        product_id: {
          type: Sequelize.CHAR(36),
          allowNull: false,
          references: {
            model: 'products',
            key: 'id',
          },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        user_id: {
          type: Sequelize.CHAR(36),
          allowNull: true,
          defaultValue: null,
          references: {
            model: 'users',
            key: 'id',
          },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        order_id: {
          type: Sequelize.CHAR(36),
          allowNull: true,
          defaultValue: null,
          references: {
            model: 'orders',
            key: 'id',
          },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        source: {
          type: Sequelize.ENUM('customer', 'admin'),
          allowNull: false,
          defaultValue: 'customer',
        },
        reviewer_name: {
          type: Sequelize.STRING(120),
          allowNull: false,
        },
        reviewer_location: {
          type: Sequelize.STRING(120),
          allowNull: true,
          defaultValue: null,
        },
        rating: {
          type: Sequelize.TINYINT.UNSIGNED,
          allowNull: false,
        },
        title: {
          type: Sequelize.STRING(150),
          allowNull: true,
          defaultValue: null,
        },
        comment: {
          type: Sequelize.TEXT,
          allowNull: false,
        },
        images: {
          type: Sequelize.JSON,
          allowNull: true,
          defaultValue: null,
        },
        is_verified_purchase: {
          type: Sequelize.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        },
        status: {
          type: Sequelize.ENUM('pending', 'approved', 'rejected'),
          allowNull: false,
          defaultValue: 'pending',
        },
        moderation_note: {
          type: Sequelize.STRING(500),
          allowNull: true,
          defaultValue: null,
        },
        moderated_by_admin_id: {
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
        moderated_at: {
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

    await queryInterface.addIndex('reviews', ['product_id', 'user_id'], {
      unique: true,
      name: 'uq_reviews_product_user',
    });

    await queryInterface.addIndex('reviews', ['product_id', 'status', 'created_at'], {
      name: 'idx_reviews_product_status_created',
    });

    await queryInterface.addIndex('reviews', ['status', 'created_at'], {
      name: 'idx_reviews_status_created',
    });

    await queryInterface.addIndex('reviews', ['user_id', 'created_at'], {
      name: 'idx_reviews_user_created',
    });

    await queryInterface.addIndex('reviews', ['order_id'], {
      name: 'idx_reviews_order_id',
    });

    await queryInterface.addIndex('reviews', ['rating'], {
      name: 'idx_reviews_rating',
    });

    await queryInterface.addIndex('reviews', ['moderated_by_admin_id'], {
      name: 'idx_reviews_moderated_by_admin_id',
    });

    await queryInterface.addIndex('reviews', ['created_by_admin_id'], {
      name: 'idx_reviews_created_by_admin_id',
    });

    await queryInterface.addIndex('reviews', ['updated_by_admin_id'], {
      name: 'idx_reviews_updated_by_admin_id',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('reviews');
  },
};
