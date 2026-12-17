import 'reflect-metadata';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AssetsController } from './assets.controller';
import { RolesGuard } from '../auth/guards/roles.guard';

describe('POST /assets/:id/transfer', () => {
  const handler = AssetsController.prototype.transfer;
  const run = (role: string) =>
    new RolesGuard(new Reflector()).canActivate({
      getHandler: () => handler,
      getClass: () => AssetsController,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    } as unknown as ExecutionContext);

  it('is guarded by the roles guard', () => {
    expect(Reflect.getMetadata('__guards__', handler)).toContain(RolesGuard);
  });

  it('rejects employees and allows managers and admins', () => {
    expect(() => run('EMPLOYEE')).toThrow(ForbiddenException);
    expect(run('MANAGER')).toBe(true);
    expect(run('ADMIN')).toBe(true);
  });
});
