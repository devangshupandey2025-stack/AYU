import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("prune old physiological data", { minutes: 5 }, internal.monitor.pruneOldData, {});

export default crons;
