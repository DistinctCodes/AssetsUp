import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { createMock } from '@golevelup/ts-jest';
import { PasswordService } from '../common/security/password.service';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { TokenRevocationService } from './token-revocation.service';
import { UserRole } from '../users/entities/user.entity';

describe('AuthService', () => {
  let authService: AuthService;
  let usersService: UsersService;
  let jwtService: JwtService;
  let passwordService: PasswordService;
  let tokenRevocation: TokenRevocationService;

  const mockUser = {
    id: 'usr-123',
    email: 'test@example.com',
    passwordHash: '$2b$10$hashpass',
    firstName: 'John',
    lastName: 'Doe',
    role: UserRole.EMPLOYEE,
    refreshTokenHash: null,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: UsersService,
          useValue: createMock<UsersService>(),
        },
        {
          provide: PasswordService,
          useValue: createMock<PasswordService>(),
        },
        {
          provide: JwtService,
          useValue: createMock<JwtService>(),
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn(
              (key: string, defaultValue?: string) =>
                defaultValue ?? 'mock-value',
            ),
          },
        },
        {
          provide: TokenRevocationService,
          useValue: {
            revoke: jest.fn().mockResolvedValue(undefined),
            isRevoked: jest.fn().mockResolvedValue(false),
          },
        },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    usersService = module.get<UsersService>(UsersService);
    jwtService = module.get<JwtService>(JwtService);
    passwordService = module.get<PasswordService>(PasswordService);
    tokenRevocation = module.get<TokenRevocationService>(TokenRevocationService);
  });

  describe('email normalisation', () => {
    it('registers with a lower-cased, trimmed email via UsersService', async () => {
      const { RegisterDto } = await import('./dto/register.dto');
      const { plainToInstance } = await import('class-transformer');
      const dto = plainToInstance(RegisterDto, {
        firstName: 'J',
        lastName: 'D',
        email: '  Jane@Corp.COM ',
        password: 'Password123!',
      });
      expect(dto.email).toBe('jane@corp.com');
    });

    it('normalises the login email before validation', async () => {
      const { LoginDto } = await import('./dto/login.dto');
      const { plainToInstance } = await import('class-transformer');
      const dto = plainToInstance(LoginDto, {
        email: 'JANE@corp.com',
        password: 'x',
      });
      expect(dto.email).toBe('jane@corp.com');
    });
  });

  describe('register', () => {
    it('should throw ConflictException when email already exists', async () => {
      jest
        .spyOn(usersService, 'findByEmail')
        .mockResolvedValue(mockUser as any);

      await expect(
        authService.register({
          email: 'test@example.com',
          password: 'Password123!',
          firstName: 'John',
          lastName: 'Doe',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should successfully register new user and return tokens', async () => {
      jest.spyOn(usersService, 'findByEmail').mockResolvedValue(null);
      jest.spyOn(usersService, 'create').mockResolvedValue(mockUser as any);
      jest.spyOn(jwtService, 'sign').mockReturnValue('mock-jwt-token');

      const result = await authService.register({
        email: 'new@example.com',
        password: 'Password123!',
        firstName: 'John',
        lastName: 'Doe',
      });

      expect(result.accessToken).toBe('mock-jwt-token');
      expect(result.user.email).toBe(mockUser.email);
    });
  });

  describe('login', () => {
    it('should throw UnauthorizedException on wrong password', async () => {
      jest
        .spyOn(usersService, 'findByEmail')
        .mockResolvedValue(mockUser as any);
      jest
        .spyOn(passwordService, 'compare')
        .mockResolvedValue(false);

      await expect(
        authService.login({
          email: 'test@example.com',
          password: 'WrongPassword',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('refreshToken', () => {
    it('should throw UnauthorizedException for invalid token', async () => {
      jest.spyOn(jwtService, 'verify').mockImplementation(() => {
        throw new Error('jwt expired');
      });

      await expect(authService.refreshToken('expired-token')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException for a revoked JTI (issue #1919)', async () => {
      const jti = 'revoked-jti-abc';
      jest.spyOn(jwtService, 'verify').mockReturnValue({
        sub: mockUser.id,
        jti,
        exp: Math.floor(Date.now() / 1000) + 3600,
      } as any);
      jest
        .spyOn(tokenRevocation, 'isRevoked')
        .mockResolvedValue(true);

      await expect(authService.refreshToken('some-refresh-token')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(tokenRevocation.isRevoked).toHaveBeenCalledWith(jti);
    });

    it('should revoke the old JTI in Redis on successful rotation (issue #1919)', async () => {
      const jti = 'old-jti';
      const exp = Math.floor(Date.now() / 1000) + 3600;
      jest.spyOn(jwtService, 'verify').mockReturnValue({
        sub: mockUser.id,
        jti,
        exp,
      } as any);
      jest.spyOn(tokenRevocation, 'isRevoked').mockResolvedValue(false);
      jest.spyOn(usersService, 'findById').mockResolvedValue({
        ...mockUser,
        isActive: true,
        refreshTokenHash: 'some-hash',
      } as any);
      // Make the hash comparison pass
      jest.spyOn(authService as any, 'hashToken').mockReturnValue('some-hash');
      jest.spyOn(jwtService, 'sign').mockReturnValue('new-token');

      await authService.refreshToken('old-refresh-token');

      expect(tokenRevocation.revoke).toHaveBeenCalledWith(jti, exp);
    });
  });

  describe('logout', () => {
    it('should revoke the refresh-token JTI in Redis on logout (issue #1919)', async () => {
      const jti = 'logout-jti';
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const refreshToken = 'some-token';
      jest.spyOn(jwtService, 'decode').mockReturnValue({
        sub: mockUser.id,
        jti,
        exp,
      });
      jest
        .spyOn(usersService, 'setRefreshTokenHash')
        .mockResolvedValue(undefined as any);

      await authService.logout(mockUser.id, refreshToken);

      expect(tokenRevocation.revoke).toHaveBeenCalledWith(jti, exp);
    });
  });
});
