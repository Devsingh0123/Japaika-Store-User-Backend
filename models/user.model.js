import { DataTypes } from 'sequelize';

export const USER_STATUSES = Object.freeze({
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
});

export const ALL_USER_STATUSES = Object.freeze(Object.values(USER_STATUSES));

export default function defineUserModel(sequelize) {
  return sequelize.define(
    'User',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      email: {
        type: DataTypes.STRING(255),
        allowNull: false,
        unique: true,
      },
      fullName: {
        type: DataTypes.STRING(120),
        allowNull: true,
        field: 'full_name',
      },
      phone: {
        type: DataTypes.STRING(20),
        allowNull: true,
      },
      isEmailVerified: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        field: 'is_email_verified',
      },
      status: {
        type: DataTypes.ENUM(...ALL_USER_STATUSES),
        allowNull: false,
        defaultValue: USER_STATUSES.ACTIVE,
      },
      blockedReason: {
        type: DataTypes.STRING(255),
        allowNull: true,
        defaultValue: null,
        field: 'blocked_reason',
      },
      blockedAt: {
        type: DataTypes.DATE,
        allowNull: true,
        defaultValue: null,
        field: 'blocked_at',
      },
      blockedByAdminId: {
        type: DataTypes.CHAR(36),
        allowNull: true,
        defaultValue: null,
        field: 'blocked_by_admin_id',
      },
      lastLoginAt: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'last_login_at',
      },
    },
    {
      tableName: 'users',
      timestamps: true,
      paranoid: true,
      underscored: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    }
  );
}
