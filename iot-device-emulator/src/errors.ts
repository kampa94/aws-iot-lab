export function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;

    try {
        const serialized = JSON.stringify(error);
        if (serialized !== undefined) return serialized;
    } catch {
        // Alcuni valori non sono serializzabili: uso la conversione standard.
    }
    try {
        return String(error);
    } catch {
        return 'Errore sconosciuto';
    }
}
