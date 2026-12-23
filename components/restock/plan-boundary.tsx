"use client"

import { Component, Suspense, type ReactNode } from "react"

import { GrowSection, Warning } from "@/components/grow/data-note"

export const PlanUnavailable = () => (
  <GrowSection title="Restock plan">
    <Warning>The plan could not be loaded. Reload the page to try again. You can still log orders, and receive them under On the way.</Warning>
  </GrowSection>
)

export const BillsUnavailable = () => (
  <GrowSection title="Bills">
    <Warning>The bills could not be loaded. Reload the page to try again.</Warning>
  </GrowSection>
)

/** For On the way and for History. */
export const ShipmentsUnavailable = () => <Warning>The shipments could not be loaded. Reload the page to try again.</Warning>

/**
 * Keeps an error in one part of the page from taking the others with it. The Suspense inside does the same
 * for the server render, which no error boundary catches: the part is then tried again in the browser.
 */
export class PlanBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error("A part of the restock plan failed", error)
  }

  render() {
    return this.state.failed ? this.props.fallback : <Suspense>{this.props.children}</Suspense>
  }
}
