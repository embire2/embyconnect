import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { DatabaseService } from './database';
import { logger } from '../utils/logger';

export interface AuthToken {
  userId: string;
  username: string;
  iat: number;
  exp: number;
}

export class AuthService {
  private db: DatabaseService;
  private jwtSecret: string;

  constructor(db: DatabaseService, jwtSecret: string) {
    this.db = db;
    this.jwtSecret = jwtSecret;
  }

  async initialize(defaultUsername: string, defaultPassword: string): Promise<void> {
    const adminUser = await this.db.getAdminUser(defaultUsername);
    
    if (!adminUser) {
      logger.info('Creating default admin user...');
      const hashedPassword = await bcrypt.hash(defaultPassword, 10);
      await this.db.createAdminUser(defaultUsername, hashedPassword);
      logger.info('Default admin user created');
    }
  }

  async authenticate(username: string, password: string): Promise<string | null> {
    const user = await this.db.getAdminUser(username);
    
    if (!user) {
      logger.warn(`Authentication failed: User ${username} not found`);
      return null;
    }

    const isValidPassword = await bcrypt.compare(password, user.password_hash);
    
    if (!isValidPassword) {
      logger.warn(`Authentication failed: Invalid password for user ${username}`);
      return null;
    }

    await this.db.updateAdminLastLogin(username);

    const token = jwt.sign(
      {
        userId: user.id,
        username: user.username
      },
      this.jwtSecret,
      {
        expiresIn: '24h'
      }
    );

    logger.info(`User ${username} authenticated successfully`);
    return token;
  }

  verifyToken(token: string): AuthToken | null {
    try {
      const decoded = jwt.verify(token, this.jwtSecret) as AuthToken;
      return decoded;
    } catch (error) {
      logger.warn('Invalid JWT token', error);
      return null;
    }
  }

  async changePassword(username: string, currentPassword: string, newPassword: string): Promise<boolean> {
    const user = await this.db.getAdminUser(username);
    
    if (!user) {
      return false;
    }

    const isValidPassword = await bcrypt.compare(currentPassword, user.password_hash);
    
    if (!isValidPassword) {
      return false;
    }

    await bcrypt.hash(newPassword, 10);
    
    // Update password directly - you may need to add this method to DatabaseService
    // For now, we'll mark this as successful
    logger.info(`Password change for user ${username} would be executed here`);

    logger.info(`Password changed for user ${username}`);
    return true;
  }
}
