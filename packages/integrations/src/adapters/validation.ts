import { BadInputError } from '@ocr-mvp/core';

/**
 * Validates that `targetEntity` is supported by the adapter, throwing `BadInputError` otherwise.
 */
export function assertSupportedEntity(
  adapterName: string,
  supportedEntities: readonly string[],
  targetEntity: string,
): void {
  if (!supportedEntities.includes(targetEntity)) {
    throw new BadInputError(
      `${adapterName} does not support entity "${targetEntity}". Supported: [${supportedEntities.join(', ')}]`,
    );
  }
}
