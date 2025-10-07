import { DatabaseService } from './database';
export interface AuthToken {
    userId: string;
    username: string;
    iat: number;
    exp: number;
}
export declare class AuthService {
    private db;
    private jwtSecret;
    constructor(db: DatabaseService, jwtSecret: string);
    initialize(defaultUsername: string, defaultPassword: string): Promise<void>;
    authenticate(username: string, password: string): Promise<string | null>;
    verifyToken(token: string): AuthToken | null;
    changePassword(username: string, currentPassword: string, newPassword: string): Promise<boolean>;
}
//# sourceMappingURL=auth.d.ts.map