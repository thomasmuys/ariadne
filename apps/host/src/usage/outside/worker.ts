import { parentPort, workerData } from 'node:worker_threads';
import type { ScanAsk } from './protocol.ts';
import { scanLogs } from './scan.ts';

/*
 * Reads the tools' logs in a worker thread of its own, so a huge or broken
 * log never holds up the host. It reads once, sends what it found and
 * ends.
 */

scanLogs(workerData as ScanAsk, (message) => parentPort?.postMessage(message));
