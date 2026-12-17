import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiKeysService } from './api-keys.service';
import { ApiKey } from './entities/api-key.entity';

interface RequestWithApiKey {
  headers: Record<string, string | string[] | undefined>;
  apiKey?: ApiKey;
}

/**
 * Guards routes that accept API-key auth. Reads the key from the `x-api-key`
 * header and validates it against the persisted, non-revoked keys before the
 * request proceeds. Apply with `@UseGuards(ApiKeyGuard)` on machine-to-machine
 * endpoints.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly apiKeys: ApiKeysService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithApiKey>();
    const header = request.headers['x-api-key'];
    const rawKey = Array.isArray(header) ? header[0] : header;

    if (!rawKey) {
      throw new UnauthorizedException('Missing API key');
    }

    const key = await this.apiKeys.validate(rawKey);
    if (!key) {
      throw new UnauthorizedException('Invalid API key');
    }
    // Downstream handlers can see which key authenticated the request.
    request.apiKey = key;
    return true;
  }
}
