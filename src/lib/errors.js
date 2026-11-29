export class AppError extends Error {
    constructor(message, { userMessage, cause } = {}) {
        super(message);
        this.name = this.constructor.name;
        this.userMessage = userMessage || 'Something went wrong. Your survey is still saved in this device';
        if (cause) {
            this.cause = cause;
        }
    }
}

export class ValidationError extends AppError {}

export class StorageError extends AppError {
    constructor(message, { reason,  ...opts } = {}) {
        super(message, { userMessage: 'Storage failed. Free up space on this device', ...opts });
        this.reason = reason || '';
    }
}

export class TransportError extends AppError {
    constructor(message, {retryable = true, ...opts } = {}) {
        super(message, {userMessage: 'Sync failed. Your survey is still saved in this device', ...opts});
        this.retryable = retryable;
    }
}

export function toUserMessage(err) {
    if (err instanceof AppError) {
        return err.userMessage;
    }
    return new AppError('Unknown error', { cause: err, userMessage: 'Something went wrong. Your survey is still saved in this device' }).userMessage;
}
