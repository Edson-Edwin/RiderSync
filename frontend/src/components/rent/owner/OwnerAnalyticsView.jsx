import React from 'react';
import { useOwnerAnalyticsQuery, formatPrice } from '../../../rentApi';
import {
  TrendingUp,
  DollarSign,
  CheckCircle2,
  Clock,
  CalendarCheck,
  Percent,
  BarChart3,
  PieChart,
  Lightbulb,
  AlertCircle
} from 'lucide-react';

const STATUS_COLORS = {
  COMPLETED: { label: 'Completed', color: '#09090b', bg: 'rgba(9, 9, 11, 0.12)' },
  ACTIVE: { label: 'Active', color: '#09090b', bg: 'rgba(9, 9, 11, 0.08)' },
  CONFIRMED: { label: 'Confirmed', color: '#09090b', bg: 'rgba(9, 9, 11, 0.08)' },
  PENDING: { label: 'Pending', color: '#71717a', bg: 'rgba(9, 9, 11, 0.05)' },
  CANCELLED: { label: 'Cancelled', color: '#71717a', bg: 'rgba(9, 9, 11, 0.03)' },
  EXPIRED: { label: 'Expired', color: '#52525b', bg: 'rgba(9, 9, 11, 0.03)' },
};

export default function OwnerAnalyticsView() {
  const { data: analytics, isLoading, isError, refetch } = useOwnerAnalyticsQuery();

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: '100px 20px', color: '#09090b' }}>
        <div style={{ fontSize: '2rem', animation: 'spin 1.5s linear infinite' }}>↻</div>
        <p style={{ marginTop: '12px', fontWeight: 600 }}>Calculating fleet earnings and metrics...</p>
      </div>
    );
  }

  if (isError || !analytics) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 20px', color: '#f87171' }}>
        <AlertCircle size={40} style={{ margin: '0 auto 12px' }} />
        <h3 style={{ fontSize: '18px', fontWeight: 800, marginBottom: '8px' }}>Failed to load analytics</h3>
        <p style={{ fontSize: '14px', color: 'rgba(9, 9, 11, 0.6)', marginBottom: '16px' }}>
          Could not aggregate performance data from the rental service.
        </p>
        <button
          onClick={() => refetch()}
          style={{
            padding: '10px 20px',
            borderRadius: '10px',
            background: '#09090b',
            color: '#f4f4f5',
            border: 'none',
            fontWeight: 700,
            cursor: 'pointer'
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  const revenueByMonth = analytics.revenueByMonth || {};
  const monthEntries = Object.entries(revenueByMonth);
  const maxRevenueMonth = monthEntries.reduce((max, [, val]) => Math.max(max, Number(val) || 0), 1);

  const bookingsByStatus = analytics.bookingsByStatus || {};
  const statusEntries = Object.entries(bookingsByStatus);
  const totalStatusCount = statusEntries.reduce((sum, [, count]) => sum + (Number(count) || 0), 0);

  return (
    <div>
      {/* Header */}
      <div style={{ marginBottom: '28px' }}>
        <h1 style={{ fontSize: '26px', fontWeight: 900, letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '10px' }}>
          <TrendingUp size={28} color="#09090b" />
          Financial & Fleet Analytics
        </h1>
        <p style={{ color: '#71717a', fontSize: '14px', marginTop: '4px' }}>
          Review gross earnings, payout pipelines, status distributions, and fleet utilization over time.
        </p>
      </div>

      {/* Top Metric Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
          gap: '16px',
          marginBottom: '28px'
        }}
      >
        <div style={{ background: '#ffffff', border: '1px solid #d4d4d8', borderRadius: '16px', padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#71717a', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Total Revenue
            </span>
            <DollarSign size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '26px', fontWeight: 900, color: '#09090b' }}>
            {formatPrice(analytics.totalRevenue || 0)}
          </div>
          <span style={{ fontSize: '11px', color: '#71717a', marginTop: '4px', display: 'block' }}>
            All-time gross booking receipts
          </span>
        </div>

        <div style={{ background: '#ffffff', border: '1px solid #d4d4d8', borderRadius: '16px', padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#71717a', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Realized Payouts
            </span>
            <CheckCircle2 size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '26px', fontWeight: 900, color: '#09090b' }}>
            {formatPrice(analytics.paidRevenue || 0)}
          </div>
          <span style={{ fontSize: '11px', color: '#71717a', marginTop: '4px', display: 'block' }}>
            Completed & confirmed trips
          </span>
        </div>

        <div style={{ background: '#ffffff', border: '1px solid #d4d4d8', borderRadius: '16px', padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#71717a', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Pending In Pipeline
            </span>
            <Clock size={18} color="#71717a" />
          </div>
          <div style={{ fontSize: '26px', fontWeight: 900, color: '#09090b' }}>
            {formatPrice(analytics.pendingRevenue || 0)}
          </div>
          <span style={{ fontSize: '11px', color: '#71717a', marginTop: '4px', display: 'block' }}>
            Awaiting rider payment or confirmation
          </span>
        </div>

        <div style={{ background: '#ffffff', border: '1px solid #d4d4d8', borderRadius: '16px', padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#71717a', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Fleet Utilization
            </span>
            <Percent size={18} color="#09090b" />
          </div>
          <div style={{ fontSize: '26px', fontWeight: 900, color: '#09090b' }}>
            {analytics.overallUtilization ? `${analytics.overallUtilization.toFixed(1)}%` : '0.0%'}
          </div>
          <span style={{ fontSize: '11px', color: '#71717a', marginTop: '4px', display: 'block' }}>
            Active / total fleet ratio
          </span>
        </div>
      </div>

      {/* Main Charts / Breakdown Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 350px), 1fr))', gap: '24px', marginBottom: '28px' }}>
        {/* Monthly Revenue Chart */}
        <div style={{ background: '#ffffff', border: '1px solid #d4d4d8', borderRadius: '16px', padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px' }}>
            <BarChart3 size={20} color="#09090b" />
            <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#09090b' }}>Revenue by Month</h3>
          </div>

          {monthEntries.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 10px', color: '#71717a', fontSize: '13px' }}>
              No monthly earnings recorded yet. Once bookings are completed, revenue trends will appear here.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {monthEntries.map(([monthStr, amount]) => {
                const numericAmount = Number(amount) || 0;
                const pct = Math.max(8, Math.round((numericAmount / maxRevenueMonth) * 100));

                return (
                  <div key={monthStr}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '6px' }}>
                      <span style={{ fontWeight: 600, color: '#e4e4e7' }}>{monthStr}</span>
                      <span style={{ fontWeight: 800, color: '#09090b' }}>{formatPrice(numericAmount)}</span>
                    </div>
                    <div style={{ width: '100%', height: '10px', background: '#e4e4e7', borderRadius: '5px', overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          background: 'linear-gradient(90deg, #52525b 0%, #09090b 100%)',
                          borderRadius: '5px',
                          transition: 'width 0.4s ease'
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Status Distribution */}
        <div style={{ background: '#ffffff', border: '1px solid #d4d4d8', borderRadius: '16px', padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px' }}>
            <PieChart size={20} color="#09090b" />
            <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#09090b' }}>Booking Status Breakdown</h3>
          </div>

          {statusEntries.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 10px', color: '#71717a', fontSize: '13px' }}>
              No booking transactions recorded yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {statusEntries.map(([statusKey, count]) => {
                const cfg = STATUS_COLORS[statusKey] || { label: statusKey, color: '#71717a', bg: 'rgba(9, 9, 11, 0.05)' };
                const numericCount = Number(count) || 0;
                const pct = totalStatusCount > 0 ? Math.round((numericCount / totalStatusCount) * 100) : 0;

                return (
                  <div
                    key={statusKey}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 14px',
                      background: '#e4e4e7',
                      borderRadius: '10px',
                      border: '1px solid #d4d4d8'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: cfg.color }} />
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#09090b' }}>{cfg.label}</span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 800, color: '#09090b' }}>
                        {numericCount}
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '12px',
                          background: cfg.bg,
                          color: cfg.color,
                          minWidth: '40px',
                          textAlign: 'center',
                          border: '1px solid #3f3f46'
                        }}
                      >
                        {pct}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Fleet Optimization Insights */}
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #d4d4d8',
          borderRadius: '16px',
          padding: '22px',
          display: 'flex',
          gap: '16px',
          alignItems: 'flex-start'
        }}
      >
        <Lightbulb size={24} color="#09090b" style={{ flexShrink: 0, marginTop: '2px' }} />
        <div>
          <h4 style={{ fontSize: '15px', fontWeight: 800, color: '#09090b', marginBottom: '6px' }}>
            Tips to Maximize Rental Earnings
          </h4>
          <ul style={{ margin: 0, paddingLeft: '18px', color: '#71717a', fontSize: '13px', lineHeight: 1.6 }}>
            <li><strong style={{ color: '#09090b' }}>High-Resolution Photos:</strong> Listings with 3+ clear photos receive up to 40% more booking inquiries.</li>
            <li><strong style={{ color: '#09090b' }}>Weekend Pricing:</strong> Set competitive daily rates for popular riding routes and Himalayan touring seasons.</li>
            <li><strong style={{ color: '#09090b' }}>Rapid Handover Confirmation:</strong> Responding to pending reservations within 1 hour significantly elevates your agency search placement.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
