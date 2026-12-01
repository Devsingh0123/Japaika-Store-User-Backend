'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. Widen admins.role temporarily so legacy roles or empty values normalize losslessly
    await queryInterface.changeColumn('admins', 'role', {
      type: Sequelize.STRING(40),
      allowNull: false,
      defaultValue: 'employee',
    });

    // 2. Map legacy 4-role values cleanly to the 3-role structure (preserving every existing admin row)
    await queryInterface.sequelize.query(`
      UPDATE admins
      SET role = CASE
        WHEN role = 'super_admin' THEN 'super_admin'
        WHEN role IN ('admin', 'catalog_manager', 'operations_manager') THEN 'admin'
        ELSE 'employee'
      END
      WHERE role NOT IN ('super_admin', 'admin', 'employee') OR role = '' OR role IS NULL
    `);

    // 3. Enforce the new 3-role ENUM on admins.role
    await queryInterface.changeColumn('admins', 'role', {
      type: Sequelize.ENUM('super_admin', 'admin', 'employee'),
      allowNull: false,
      defaultValue: 'employee',
    });

    // 4. Add permissions JSON column directly on admins (Option A: initialize existing accounts to [])
    await queryInterface.addColumn('admins', 'permissions', {
      type: Sequelize.JSON,
      allowNull: true,
      after: 'role',
    });

    await queryInterface.sequelize.query(
      "UPDATE admins SET permissions = '[]' WHERE permissions IS NULL"
    );

    await queryInterface.changeColumn('admins', 'permissions', {
      type: Sequelize.JSON,
      allowNull: false,
      after: 'role',
    });

    const versionRes = await queryInterface.sequelize.query('SELECT VERSION() AS dbVersion');
    const dbVersion = String(versionRes?.[0]?.[0]?.dbVersion || '');
    if (/mariadb/i.test(dbVersion)) {
      await queryInterface.sequelize.query(
        "ALTER TABLE admins MODIFY COLUMN permissions JSON NOT NULL DEFAULT '[]' AFTER role"
      );
    } else if (dbVersion) {
      await queryInterface.sequelize.query(
        'ALTER TABLE admins MODIFY COLUMN permissions JSON NOT NULL DEFAULT (JSON_ARRAY()) AFTER role'
      );
    }
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeColumn('admins', 'permissions');

    await queryInterface.changeColumn('admins', 'role', {
      type: Sequelize.STRING(40),
      allowNull: false,
      defaultValue: 'support_moderator',
    });

    await queryInterface.sequelize.query(`
      UPDATE admins
      SET role = CASE
        WHEN role = 'super_admin' THEN 'super_admin'
        WHEN role = 'admin' THEN 'operations_manager'
        ELSE 'support_moderator'
      END
      WHERE role NOT IN ('super_admin', 'catalog_manager', 'operations_manager', 'support_moderator')
    `);

    await queryInterface.changeColumn('admins', 'role', {
      type: Sequelize.ENUM(
        'super_admin',
        'catalog_manager',
        'operations_manager',
        'support_moderator'
      ),
      allowNull: false,
      defaultValue: 'support_moderator',
    });
  },
};
