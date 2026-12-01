'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('users', 'blocked_reason', {
      type: Sequelize.STRING(255),
      allowNull: true,
      defaultValue: null,
      after: 'status',
    });

    await queryInterface.addColumn('users', 'blocked_at', {
      type: Sequelize.DATE,
      allowNull: true,
      defaultValue: null,
      after: 'blocked_reason',
    });

    await queryInterface.addColumn('users', 'blocked_by_admin_id', {
      type: Sequelize.CHAR(36),
      allowNull: true,
      defaultValue: null,
      after: 'blocked_at',
      references: {
        model: 'admins',
        key: 'id',
      },
      onUpdate: 'CASCADE',
      onDelete: 'SET NULL',
    });

    await queryInterface.addIndex('users', ['blocked_by_admin_id'], {
      name: 'idx_users_blocked_by_admin_id',
    });
  },

  async down(queryInterface) {
    if (typeof queryInterface.getForeignKeyReferencesForTable === 'function') {
      const fkRefs = await queryInterface.getForeignKeyReferencesForTable('users');
      for (const fk of fkRefs) {
        if (fk.columnName === 'blocked_by_admin_id' && fk.constraintName) {
          await queryInterface.removeConstraint('users', fk.constraintName);
        }
      }
    }

    await queryInterface.removeIndex('users', 'idx_users_blocked_by_admin_id');
    await queryInterface.removeColumn('users', 'blocked_by_admin_id');
    await queryInterface.removeColumn('users', 'blocked_at');
    await queryInterface.removeColumn('users', 'blocked_reason');
  },
};
