import { useEffect, useState } from 'react';
import { onStatus } from './selector';

export function useWorkerStatus(): string | null {
    const [status, setStatus] = useState<string | null>(null);
    useEffect(() => onStatus(setStatus), []);
    return status;
}
