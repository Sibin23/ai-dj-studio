const { createErrorRecord, logError } = require('../src/utils/safeLogger');

describe('safe structured error logging', () => {
  test('includes correlation and lounge IDs without logging arbitrary error data', () => {
    const error = Object.assign(
      new Error('Authorization header must not be logged'),
      { code: 'E_DATABASE' },
    );
    const record = createErrorRecord('socket_operation_failed', {
      correlationId: 'corr-123',
      loungeId: '507f1f77bcf86cd799439011',
      operation: 'chat_send',
      password: 'REDACTION_SENTINEL_91C2',
    }, error);

    expect(record).toMatchObject({
      event: 'socket_operation_failed',
      correlationId: 'corr-123',
      loungeId: '507f1f77bcf86cd799439011',
      operation: 'chat_send',
      errorType: 'Error',
      errorCode: 'E_DATABASE',
    });
    expect(JSON.stringify(record)).not.toContain('REDACTION_SENTINEL_91C2');
    expect(record).not.toHaveProperty('message');
    expect(record).not.toHaveProperty('stack');
    expect(record).not.toHaveProperty('password');
  });

  test('retains only allowlisted configuration diagnostics', () => {
    const missingEnvError = new Error(
      'Missing required environment variables: MONGODB_URI, PORT',
    );
    const untrustedError = new Error('MONGODB_URI contains private connection data');

    expect(createErrorRecord('server_startup_failed', {}, missingEnvError).errorSummary)
      .toBe('Missing required environment variables: MONGODB_URI, PORT');
    expect(createErrorRecord('server_startup_failed', {}, untrustedError))
      .not.toHaveProperty('errorSummary');
  });

  test('logs structured records and returns their correlation ID', () => {
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const correlationId = logError(
        'http_request_failed',
        { operation: 'express_error_handler' },
        new Error('internal details'),
      );
      const record = JSON.parse(output.mock.calls[0][0]);
      expect(record.correlationId).toBe(correlationId);
      expect(record.event).toBe('http_request_failed');
      expect(record.level).toBe('error');
    } finally {
      output.mockRestore();
    }
  });
});
