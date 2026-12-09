import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { LearnPathPublicUser } from '@domain/learn-path/learn-path-user.entity';
import { VerifyLearnPathSessionUseCase } from '@application/learn-path/use-cases/verify-learn-path-session.use-case';

// Accepts only typ "learn-path" tokens of a user that still exists
@Injectable()
export class LearnPathGuard implements CanActivate {
  constructor(private readonly verify: VerifyLearnPathSessionUseCase) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const [scheme, token] = String(req.headers?.authorization ?? '').split(' ');
    const user =
      scheme?.toLowerCase() === 'bearer' && token
        ? await this.verify.execute(token)
        : null;
    if (!user) throw new UnauthorizedException();
    req.learnPathUser = user;
    return true;
  }
}

export const CurrentLearnPathUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): LearnPathPublicUser =>
    ctx.switchToHttp().getRequest().learnPathUser,
);
