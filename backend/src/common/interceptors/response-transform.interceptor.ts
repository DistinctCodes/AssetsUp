import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  StreamableFile,
} from '@nestjs/common';
import { Stream } from 'stream';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface ResponseEnvelope<T> {
  success: boolean;
  data: T;
  message?: string;
}

@Injectable()
export class ResponseTransformInterceptor<T> implements NestInterceptor<
  T,
  ResponseEnvelope<T>
> {
  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<ResponseEnvelope<T>> {
    return next.handle().pipe(
      map((data) => {
        // Binary responses must reach the client byte for byte.
        if (
          data instanceof StreamableFile ||
          data instanceof Stream ||
          Buffer.isBuffer(data)
        ) {
          return data as unknown as ResponseEnvelope<T>;
        }
        return { success: true, data };
      }),
    );
  }
}
