import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';

export const GetUser = createParamDecorator(
  (
    data:
      | keyof import('../interfaces/auth-response.interface').AuthUser
      | undefined,
    ctx: ExecutionContext,
  ) => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user;
    // An id is used as the actor on writes, so never let it be empty.
    if (data === 'id' && !user?.id) {
      throw new UnauthorizedException();
    }
    return data ? user?.[data] : user;
  },
);
