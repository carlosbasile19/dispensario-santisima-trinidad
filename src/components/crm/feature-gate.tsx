import type { ReactNode } from "react";

import { FEATURE_INFO, type Feature } from "@/lib/crm/features";
import { getViewer } from "@/lib/crm/viewer";
import { FeatureOff } from "./ui";

/**
 * The pages of a feature, for the clinics that have it switched on. It is the
 * layout of each feature's folder, so no page under it needs its own check.
 * The database agrees: a feature's tables answer nothing while it is off.
 */
export async function FeatureGate({ feature, children }: { feature: Feature; children: ReactNode }) {
  const viewer = await getViewer();
  if (!viewer.has(feature)) return <FeatureOff section={FEATURE_INFO[feature].label} />;
  return children;
}
