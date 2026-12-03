"use client";

import { createContext, useContext, type ReactNode } from "react";

import { MAIN_CLINIC, type ClinicContact } from "@/lib/booking/contact";

// The clinic a page speaks for, for the client components that name it or
// link to it (the booking flow, the information form, the share links of the
// dashboard). Without a provider it is the main clinic.

const Context = createContext<ClinicContact>(MAIN_CLINIC);

export function ClinicContactProvider({ clinic, children }: { clinic: ClinicContact; children: ReactNode }) {
  return <Context value={clinic}>{children}</Context>;
}

export const useClinicContact = () => useContext(Context);
