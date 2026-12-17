import 'reflect-metadata';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { GetUser } from './get-user.decorator';
import { PurchaseOrdersController } from '../../purchase-orders/purchase-orders.controller';

function factory() {
  class Probe {
    handler(@GetUser('id') id: string) {
      return id;
    }
  }
  const metadata = Reflect.getMetadata(ROUTE_ARGS_METADATA, Probe, 'handler');
  return (Object.values(metadata)[0] as any).factory;
}

const context = (user: unknown) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('actor identity', () => {
  it('is the authenticated user id', () => {
    expect(factory()('id', context({ id: 'u-9' }))).toBe('u-9');
  });

  it('is a 401 when there is no user', () => {
    expect(() => factory()('id', context(undefined))).toThrow(
      UnauthorizedException,
    );
  });

  it('records the caller as the approver', () => {
    const service = { approve: jest.fn() };

    new PurchaseOrdersController(service as never).approve('po-1', 'u-9');

    expect(service.approve).toHaveBeenCalledWith('po-1', 'u-9');
  });
});
