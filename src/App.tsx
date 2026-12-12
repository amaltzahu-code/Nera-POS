import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '@/context/AuthContext'
import { ToastProvider } from '@/context/ToastContext'
import { AppShell } from '@/components/layout/AppShell'
import { RequireAbility, RequireAuth, RequirePlatformAdmin } from '@/components/RouteGuards'
import { FullPageLoader } from '@/components/ui'
import { isSupabaseConfigured } from '@/lib/supabase'
import SetupRequired from '@/pages/SetupRequired'
import Login from '@/pages/Login'
import POS from '@/pages/POS'

// The till screen is eager; everything else is split out so a phone on a
// 2G connection gets to billing as fast as possible.
const Onboarding = lazy(() => import('@/pages/Onboarding'))
const Dashboard = lazy(() => import('@/pages/Dashboard'))
const Inventory = lazy(() => import('@/pages/Inventory'))
const Customers = lazy(() => import('@/pages/Customers'))
const CustomerDetail = lazy(() => import('@/pages/CustomerDetail'))
const Invoices = lazy(() => import('@/pages/Invoices'))
const Reports = lazy(() => import('@/pages/Reports'))
const Settings = lazy(() => import('@/pages/Settings'))
const Staff = lazy(() => import('@/pages/Staff'))
const SuperAdmin = lazy(() => import('@/pages/SuperAdmin'))

export default function App() {
  if (!isSupabaseConfigured) return <SetupRequired />

  return (
    <AuthProvider>
      <ToastProvider>
        <Suspense fallback={<FullPageLoader />}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/onboarding" element={<Onboarding />} />

            <Route
              path="/super-admin"
              element={
                <RequirePlatformAdmin>
                  <SuperAdmin />
                </RequirePlatformAdmin>
              }
            />

            <Route
              element={
                <RequireAuth>
                  <AppShell />
                </RequireAuth>
              }
            >
              <Route index element={<Navigate to="/pos" replace />} />
              <Route path="/pos" element={<POS />} />
              <Route
                path="/dashboard"
                element={
                  <RequireAbility ability="reports.view">
                    <Dashboard />
                  </RequireAbility>
                }
              />
              <Route
                path="/inventory"
                element={
                  <RequireAbility ability="inventory.view">
                    <Inventory />
                  </RequireAbility>
                }
              />
              <Route
                path="/customers"
                element={
                  <RequireAbility ability="customer.create">
                    <Customers />
                  </RequireAbility>
                }
              />
              <Route
                path="/customers/:id"
                element={
                  <RequireAbility ability="customer.create">
                    <CustomerDetail />
                  </RequireAbility>
                }
              />
              <Route
                path="/invoices"
                element={
                  <RequireAbility ability="invoice.viewAll">
                    <Invoices />
                  </RequireAbility>
                }
              />
              <Route
                path="/reports"
                element={
                  <RequireAbility ability="reports.view">
                    <Reports />
                  </RequireAbility>
                }
              />
              <Route
                path="/staff"
                element={
                  <RequireAbility ability="staff.manage">
                    <Staff />
                  </RequireAbility>
                }
              />
              <Route
                path="/settings"
                element={
                  <RequireAbility ability="settings.manage">
                    <Settings />
                  </RequireAbility>
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/pos" replace />} />
          </Routes>
        </Suspense>
      </ToastProvider>
    </AuthProvider>
  )
}
