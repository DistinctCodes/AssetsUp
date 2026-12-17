import 'reflect-metadata';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AssetsController } from './assets.controller';
import { RolesGuard } from '../auth/guards/roles.guard';

describe('single-asset writes require ADMIN or MANAGER', () => {
  const guard = new RolesGuard(new Reflector());
  const context = (handler: unknown, role: string) =>
    ({
      getHandler: () => handler,
      getClass: () => AssetsController,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    }) as unknown as ExecutionContext;

  it.each(['create', 'update', 'delete'] as const)('%s', (name) => {
    const handler = AssetsController.prototype[name];

    expect(Reflect.getMetadata('__guards__', handler)).toContain(RolesGuard);
    expect(() => guard.canActivate(context(handler, 'EMPLOYEE'))).toThrow(
      ForbiddenException,
    );
    expect(guard.canActivate(context(handler, 'ADMIN'))).toBe(true);
    expect(guard.canActivate(context(handler, 'MANAGER'))).toBe(true);
  });
});
