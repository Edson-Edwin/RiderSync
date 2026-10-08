import re

with open('frontend/src/components/rides/RideDetailsPane.jsx', 'r') as f:
    content = f.read()

# For creator
creator_block = """                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{creatorName}</div>
                      <div style={{ fontSize: '11px', color: '#059669', fontWeight: 600 }}>Ride Leader</div>
                    </div>
                  </div>"""

creator_replacement = """                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{creatorName}</div>
                      <div style={{ fontSize: '11px', color: '#059669', fontWeight: 600 }}>Ride Leader</div>
                    </div>
                    <div>
                      {activeTelemetryUsers.has(String(creatorId)) ? <Wifi size={16} color="#10b981" /> : <WifiOff size={16} color="#9ca3af" />}
                    </div>
                  </div>"""

content = content.replace(creator_block, creator_replacement)

# For others
others_block = """                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{name}</div>
                          <div style={{ fontSize: '11px', color: '#6b7280' }}>Rider</div>
                        </div>
                      </div>"""

others_replacement = """                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{name}</div>
                          <div style={{ fontSize: '11px', color: '#6b7280' }}>Rider</div>
                        </div>
                        <div>
                          {activeTelemetryUsers.has(String(getUid(p))) ? <Wifi size={16} color="#10b981" /> : <WifiOff size={16} color="#9ca3af" />}
                        </div>
                      </div>"""

content = content.replace(others_block, others_replacement)

with open('frontend/src/components/rides/RideDetailsPane.jsx', 'w') as f:
    f.write(content)
