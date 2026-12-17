import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { TokenRevocationService } from './token-revocation.service';
import { UserRole } from '../users/entities/user.entity';

const user = (over: Record<string, unknown> = {}) => ({
  id: 'u-1',
  email: 'a@b.com',
  firstName: 'A',
  lastName: 'B',
  role: UserRole.EMPLOYEE,
  passwordHash: 'hash',
  isActive: true,
  refreshTokenHash: 'stored',
  ...over,
});

function build(found: any) {
  const users: any = {
    findByEmail: jest.fn().mockResolvedValue(found),
    findById: jest.fn().mockResolvedValue(found),
    setRefreshTokenHash: jest.fn().mockResolvedValue(undefined),
    setLastLogin: jest.fn().mockResolvedValue(undefined),
  };
  const jwt: any = {
    sign: jest.fn().mockReturnValue('signed'),
    verify: jest.fn(),
    decode: jest.fn(),
  };
  const config: any = { get: jest.fn((_k: string, d?: string) => d ?? 'secret') };
  const passwords: any = { compare: jest.fn().mockResolvedValue(true), hash: jest.fn() };

  // Redis-backed revocation store: use an in-memory Map as the test double so
  // that tests remain fast and do not need a real Redis connection. This is
  // acceptable because the unit under test is AuthService, not the store.
  const revokedSet = new Map<string, number>();
  const tokenRevocation: TokenRevocationService = {
    revoke: jest.fn(async (jti: string, exp: number) => {
      revokedSet.set(jti, exp);
    }),
    isRevoked: jest.fn(async (jti: string) => revokedSet.has(jti)),
  } as unknown as TokenRevocationService;

  const service = new AuthService(users, jwt, config, tokenRevocation, undefined, passwords);
  return { service, users, jwt, tokenRevocation, revokedSet };
}

describe('AuthService.login', () => {
  it('records lastLoginAt on success', async () => {
    const { service, users } = build(user());
    await service.login({ email: 'a@b.com', password: 'pw' });
    expect(users.setLastLogin).toHaveBeenCalledWith('u-1');
  });

  it('rejects a deactivated user and issues no tokens', async () => {
    const { service, users } = build(user({ isActive: false }));
    await expect(service.login({ email: 'a@b.com', password: 'pw' })).rejects.toThrow(
      UnauthorizedException,
    );
    expect(users.setRefreshTokenHash).not.toHaveBeenCalled();
    expect(users.setLastLogin).not.toHaveBeenCalled();
  });

  it('does not reveal the account status when the password is wrong', async () => {
    const { service } = build(user({ isActive: false }));
    (service as any).passwords.compare.mockResolvedValue(false);
    await expect(service.login({ email: 'a@b.com', password: 'bad' })).rejects.toThrow(
      'Invalid credentials',
    );
  });
});

describe('AuthService.refreshToken', () => {
  it('rejects a deactivated user and revokes the stored session', async () => {
    const { service, users, jwt } = build(user({ isActive: false }));
    jwt.verify.mockReturnValue({ sub: 'u-1', jti: 'j-1', exp: 9999999999 });

    await expect(service.refreshToken('token')).rejects.toThrow(
      /deactivated/,
    );
    expect(users.setRefreshTokenHash).toHaveBeenCalledWith('u-1', null);
  });

  it('rejects when the session was revoked (password change clears the hash)', async () => {
    const { service, jwt } = build(user({ refreshTokenHash: null }));
    jwt.verify.mockReturnValue({ sub: 'u-1', jti: 'j-1', exp: 9999999999 });
    await expect(service.refreshToken('token')).rejects.toThrow(/revoked/);
  });
});

describe('AuthService.logout', () => {
  it('revokes the JTI in Redis on logout so it cannot be refreshed (issue #1919)', async () => {
    const { service, jwt, users, tokenRevocation, revokedSet } = build(user());
    jwt.decode.mockReturnValue({ sub: 'u-1', jti: 'j-1', exp: 9999999999 });

    await service.logout('u-1', 'refresh-token');

    expect(tokenRevocation.revoke).toHaveBeenCalledWith('j-1', 9999999999);
    expect(revokedSet.has('j-1')).toBe(true);
    expect(users.setRefreshTokenHash).toHaveBeenCalledWith('u-1', null);

    // A subsequent refreshToken call with the same JTI is now rejected
    jwt.verify.mockReturnValue({ sub: 'u-1', jti: 'j-1', exp: 9999999999 });
    await expect(service.refreshToken('refresh-token')).rejects.toThrow(/revoked/);
  });

  it("ignores a refresh token that belongs to someone else", async () => {
    const { service, jwt, tokenRevocation } = build(user());
    jwt.decode.mockReturnValue({ sub: 'someone-else', jti: 'j-9', exp: 9999999999 });
    await service.logout('u-1', 'their-token');
    expect(tokenRevocation.revoke).not.toHaveBeenCalled();
  });

  it('still logs out without a refresh token', async () => {
    const { service, users } = build(user());
    await expect(service.logout('u-1')).resolves.toEqual({ message: 'Logged out successfully' });
    expect(users.setRefreshTokenHash).toHaveBeenCalledWith('u-1', null);
  });
});
