import { Request, Response, NextFunction } from 'express';
import { AuthService } from '../services/auth';
export interface AuthRequest extends Request {
    user?: {
        userId: string;
        username: string;
    };
}
export declare function createAuthMiddleware(authService: AuthService): (req: AuthRequest, res: Response, next: NextFunction) => Response | void;
//# sourceMappingURL=auth.d.ts.map