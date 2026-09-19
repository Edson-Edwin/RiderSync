import re

with open("frontend/src/components/RidesView.jsx", "r") as f:
    content = f.read()

# 1. Main containers background: dark blue -> white
content = content.replace("background: 'rgba(15, 23, 42, 0.85)'", "background: '#ffffff'")
content = content.replace("background: 'rgba(15, 23, 42, 0.8)'", "background: '#ffffff'")
content = content.replace("border: '1px solid rgba(255, 255, 255, 0.12)'", "border: '1px solid #e5e7eb', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)'")

# 2. Text colors from white to black
content = content.replace("color: '#ffffff'", "color: '#111827'")
content = content.replace("color: '#fff'", "color: '#111827'")
content = content.replace("color: '#e2e8f0'", "color: '#4b5563'")
content = content.replace("color: '#e2e8f0'", "color: '#4b5563'")

# 3. Inputs and Textareas backgrounds
content = content.replace("background: 'rgba(255, 255, 255, 0.05)'", "background: '#f9fafb'")
content = content.replace("border: '1px solid rgba(255, 255, 255, 0.15)'", "border: '1px solid #d1d5db'")
content = content.replace("background: '#1e293b'", "background: '#ffffff'")
content = content.replace("background: 'rgba(0,0,0,0.3)'", "background: '#ffffff'")
content = content.replace("border: '1px solid rgba(255,255,255,0.1)'", "border: '1px solid #d1d5db'")

# 4. Progress indicators
content = content.replace("background: createStep === 1 ? 'var(--accent-teal)' : 'rgba(255, 255, 255, 0.2)'", "background: createStep === 1 ? '#000000' : '#e5e7eb'")
content = content.replace("color: createStep === 1 ? '#0f172a' : '#fff'", "color: createStep === 1 ? '#ffffff' : '#6b7280'")
content = content.replace("background: createStep === 2 ? 'var(--accent-teal)' : 'rgba(255, 255, 255, 0.2)'", "background: createStep === 2 ? '#000000' : '#e5e7eb'")
content = content.replace("color: createStep === 2 ? '#0f172a' : '#fff'", "color: createStep === 2 ? '#ffffff' : '#6b7280'")

# 5. Buttons to Black Background / White Text
content = content.replace("background: 'var(--accent-teal)', color: '#0f172a'", "background: '#000000', color: '#ffffff'")
content = content.replace("background: 'var(--accent-teal)'", "background: '#000000'")
content = content.replace("color: '#0f172a'", "color: '#ffffff'")

# Fix up the back button / secondary buttons
content = content.replace("background: 'rgba(255, 255, 255, 0.1)', color: '#ffffff'", "background: 'transparent', color: '#4b5563', border: '1px solid #d1d5db'")
content = content.replace("background: 'rgba(255, 255, 255, 0.1)'", "background: '#f3f4f6'")

# Waypoint cards
content = content.replace("background: 'rgba(255, 255, 255, 0.03)'", "background: '#ffffff'")
content = content.replace("border: '1px solid rgba(255, 255, 255, 0.08)'", "border: '1px solid #e5e7eb'")

with open("frontend/src/components/RidesView.jsx", "w") as f:
    f.write(content)

print("Styles replaced.")
