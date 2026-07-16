import { useState } from 'react'

function App() {
  // Products initial state
  const [products, setProducts] = useState([
    {
      id: 1,
      name: 'สูตร 1 มะขามวิตามิน',
      emoji: '🍊',
      colorName: 'ส้ม',
      threshold: 120,
      stock: 125,
      zone: 'Zone A',
      jarColor: '#F97316', // Orange
      bgGradient: 'from-orange-50 to-amber-50/30'
    },
    {
      id: 2,
      name: 'สูตร 2 มะนาว AHA',
      emoji: '🍋',
      colorName: 'เขียว',
      threshold: 80,
      stock: 76, // Starts below threshold to show alert
      zone: 'Zone B',
      jarColor: '#10B981', // Emerald Green
      bgGradient: 'from-emerald-50 to-teal-50/30'
    },
    {
      id: 3,
      name: 'สูตร 3 มิกเบอร์รี่ (ขายดีที่สุด)',
      emoji: '✨🍓',
      colorName: 'ชมพู',
      threshold: 150,
      stock: 154,
      zone: 'Zone C',
      jarColor: '#EC4899', // Pink
      bgGradient: 'from-pink-50 to-rose-50/30'
    }
  ])

  // Get current Thai local time formatted (HH:MM:SS)
  const getFormattedTime = () => {
    const now = new Date()
    return now.toTimeString().split(' ')[0]
  }

  // Activity Log state
  const [logs, setLogs] = useState([
    { id: 1, time: getFormattedTime(), message: 'ระบบควบคุมคลังสินค้าสครับผิวอัจฉริยะเริ่มต้นทำงาน' },
    { id: 2, time: getFormattedTime(), message: 'เซ็นเซอร์ตรวจสอบน้ำหนักและปริมาณสต็อกแบบเรียลไทม์ ออนไลน์' }
  ])

  // Handle Adjust Stock
  const handleAdjustStock = (id, action) => {
    setProducts(prevProducts =>
      prevProducts.map(p => {
        if (p.id === id) {
          let newStock = p.stock
          if (action === 'increase') {
            newStock = p.stock + 1
          } else if (action === 'decrease' && p.stock > 0) {
            newStock = p.stock - 1
          } else {
            return p
          }

          // Format log message
          const actionWord = action === 'increase' ? 'เติม' : 'หยิบ'
          const directionWord = action === 'increase' ? 'เข้า' : 'ออก'
          const cleanName = p.name.split(' (')[0] // remove (ขายดีที่สุด) for cleaner logs
          
          const newLog = {
            id: Date.now(),
            time: getFormattedTime(),
            message: `${actionWord} ${cleanName} ${directionWord} (เหลือ ${newStock} ชิ้น)`
          }
          setLogs(prev => [newLog, ...prev])

          return { ...p, stock: newStock }
        }
        return p
      })
    )
  }

  const handleClearLogs = () => {
    setLogs([
      { id: Date.now(), time: getFormattedTime(), message: 'เคลียร์ประวัติการทำงานของคลังสินค้าแล้ว' }
    ])
  }

  // Calculate statistics
  const totalStock = products.reduce((acc, p) => acc + p.stock, 0)
  const criticalCount = products.filter(p => p.stock < p.threshold).length

  return (
    <div className="min-h-screen bg-[#f5f5f7] text-zinc-950 font-sans antialiased selection:bg-zinc-900 selection:text-white flex flex-col">
      
      {/* Header Navbar */}
      <header className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-zinc-200/50">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-zinc-900 text-white rounded-xl">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
              </svg>
            </div>
            <div>
              <h1 className="text-[15px] font-bold tracking-tight text-zinc-900">Scrubs Warehouse</h1>
              <p className="text-[10px] text-zinc-400 font-medium">Monitoring & Control Unit</p>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span className="text-xs font-semibold text-zinc-500">ระบบคลังสินค้าทำงานปกติ</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 space-y-12">
        
        {/* Title Section */}
        <section className="space-y-2">
          <h2 className="text-3xl font-extrabold tracking-tight text-zinc-900 sm:text-4xl">
            ระบบตรวจสอบคลังสินค้าสครับผิวอัจฉริยะ
          </h2>
          <p className="text-sm sm:text-base text-zinc-500 font-normal max-w-3xl">
            ตรวจสอบระดับสต็อกสินค้าสครับผิวแบบเรียลไทม์ พร้อมระบบแจ้งเตือนวิกฤตอัตโนมัติเมื่อสินค้าต่ำกว่าเกณฑ์ควบคุม
          </p>
        </section>

        {/* 3-Column Product Cards Grid */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {products.map(p => {
            const isCritical = p.stock < p.threshold
            
            return (
              <div 
                key={p.id}
                className={`bg-white border rounded-3xl p-8 flex flex-col justify-between min-h-[300px] transition-all duration-500 relative overflow-hidden group ${
                  isCritical 
                    ? 'border-rose-300 animate-border-pulse bg-rose-50/10' 
                    : 'border-zinc-200/80 hover:shadow-lg hover:border-zinc-300'
                }`}
              >
                {/* Subtle top background glow decoration */}
                <div className={`absolute top-0 right-0 w-36 h-36 bg-gradient-to-br ${p.bgGradient} rounded-full translate-x-12 -translate-y-12 -z-0`}></div>
                
                <div className="z-10 space-y-6">
                  {/* Top line: Zone tag & Jar Graphic */}
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-zinc-100 text-zinc-800 border border-zinc-200/50">
                        {p.zone}
                      </span>
                      <h3 className="text-lg font-bold text-zinc-900 mt-3 tracking-tight">{p.name}</h3>
                    </div>

                    {/* Cosmetic Jar SVG */}
                    <div className="p-2.5 bg-white border border-zinc-100 rounded-2xl shadow-sm">
                      <svg className="w-10 h-10" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                        {/* Lid */}
                        <rect x="12" y="10" width="24" height="5" rx="1.5" fill="#3F3F46" />
                        {/* Highlights on lid */}
                        <line x1="15" y1="12.5" x2="33" y2="12.5" stroke="white" strokeWidth="1" strokeOpacity="0.3" />
                        {/* Jar Body */}
                        <path d="M14 15H34V34C34 38 31 38 27 38H21C17 38 14 38 14 34V15Z" fill={p.jarColor} fillOpacity="0.8" stroke="#27272A" strokeWidth="1.5" />
                        {/* Jar Content Texture Accent */}
                        <path d="M16 28C20 29 28 27 32 29" stroke="white" strokeWidth="1.5" strokeOpacity="0.4" strokeLinecap="round" />
                        {/* Label */}
                        <rect x="18" y="20" width="12" height="8" rx="1" fill="white" stroke="#27272A" strokeWidth="1" />
                        <text x="24" y="26" textAnchor="middle" fontSize="6" fontWeight="bold" fill="#27272A">{p.emoji.slice(-2)}</text>
                      </svg>
                    </div>
                  </div>

                  {/* Stock Quantity Display */}
                  <div>
                    <span className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider">สต็อกคงเหลือ</span>
                    <div className="flex items-baseline space-x-1.5 mt-1">
                      <span className={`text-5xl font-black tracking-tighter ${isCritical ? 'text-rose-600' : 'text-zinc-900'}`}>
                        {p.stock}
                      </span>
                      <span className={`text-xs font-semibold ${isCritical ? 'text-rose-500' : 'text-zinc-400'}`}>ชิ้น</span>
                    </div>
                  </div>

                  {/* Threshold & Alarm Indicator */}
                  <div className="pt-2 flex justify-between items-center text-xs">
                    <span className="text-zinc-400 font-medium">เกณฑ์ขั้นต่ำ (Threshold): <strong className="text-zinc-700">{p.threshold}</strong></span>
                    
                    {isCritical ? (
                      <span className="inline-flex items-center text-[10px] font-bold text-rose-600 space-x-1 bg-rose-100/60 px-2 py-0.5 rounded-md border border-rose-200">
                        <svg className="w-3 h-3 animate-bounce" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                        <span>ต่ำกว่าเกณฑ์!</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center text-[10px] font-bold text-emerald-600 space-x-1 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
                        <span>🟢 ปลอดภัย</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Counter Adjustment Buttons */}
                <div className="flex items-center space-x-3 mt-8 z-10">
                  <button
                    onClick={() => handleAdjustStock(p.id, 'decrease')}
                    className="w-10 h-10 rounded-full border border-zinc-200 hover:border-zinc-950 hover:bg-zinc-950 hover:text-white hover:scale-105 active:scale-95 transition-all duration-200 flex items-center justify-center text-zinc-500 font-semibold select-none text-lg bg-white"
                  >
                    －
                  </button>
                  <button
                    onClick={() => handleAdjustStock(p.id, 'increase')}
                    className="w-10 h-10 rounded-full border border-zinc-200 hover:border-zinc-950 hover:bg-zinc-950 hover:text-white hover:scale-105 active:scale-95 transition-all duration-200 flex items-center justify-center text-zinc-500 font-semibold select-none text-lg bg-white"
                  >
                    ＋
                  </button>
                </div>
              </div>
            )
          })}
        </section>

        {/* Activity Log Section (Split Layout Left/Right) */}
        <section className="bg-white border border-zinc-200/80 rounded-3xl p-8 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-8">
          
          {/* Left Column: Overall Status Metrics */}
          <div className="md:col-span-1 space-y-6 md:border-r md:border-zinc-100 md:pr-8">
            <div>
              <h3 className="text-lg font-bold text-zinc-900">สรุปสถานะคลังสินค้า</h3>
              <p className="text-xs text-zinc-400">ภาพรวมสต็อกสครับผิวทั้งหมด</p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="bg-zinc-50 p-4 rounded-2xl border border-zinc-100">
                <span className="text-[10px] text-zinc-400 font-semibold uppercase tracking-wider">สต็อกทั้งหมด</span>
                <p className="text-2xl font-black text-zinc-900 mt-1">{totalStock} <span className="text-xs font-normal text-zinc-500">ชิ้น</span></p>
              </div>
              <div className="bg-zinc-50 p-4 rounded-2xl border border-zinc-100">
                <span className="text-[10px] text-zinc-400 font-semibold uppercase tracking-wider">สูตรวิกฤต</span>
                <p className={`text-2xl font-black mt-1 ${criticalCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                  {criticalCount} <span className="text-xs font-normal text-zinc-500">สูตร</span>
                </p>
              </div>
            </div>

            <div className="bg-zinc-50/50 p-4 rounded-2xl border border-zinc-100 text-xs text-zinc-500 space-y-2">
              <div className="flex justify-between">
                <span>ความชื้นห้องคลังสินค้า</span>
                <span className="font-semibold text-zinc-800">42% RH</span>
              </div>
              <div className="flex justify-between">
                <span>อุณหภูมิห้องคลังสินค้า</span>
                <span className="font-semibold text-zinc-800">22.4 °C</span>
              </div>
              <div className="flex justify-between">
                <span>ผู้ดูแลระบบที่ล็อกอิน</span>
                <span className="font-semibold text-zinc-800">Admin 01 (คลังใหญ่)</span>
              </div>
            </div>
          </div>

          {/* Right Columns: Dynamic Log */}
          <div className="md:col-span-2 space-y-6 flex flex-col justify-between">
            <div className="flex justify-between items-center pb-2 border-b border-zinc-100">
              <div>
                <h3 className="text-lg font-bold text-zinc-900">ประวัติการทำงาน (Activity Log)</h3>
                <p className="text-xs text-zinc-400">บันทึกพฤติกรรมการหยิบและเติมสต็อกสครับผิวเรียลไทม์</p>
              </div>
              <button
                onClick={handleClearLogs}
                className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 px-3 py-1.5 rounded-xl hover:bg-zinc-50 border border-zinc-200/60 hover:border-zinc-300 transition-all duration-200 active:scale-95 select-none bg-white"
              >
                เคลียร์ประวัติ
              </button>
            </div>

            {/* Log List */}
            <div className="max-h-[160px] overflow-y-auto space-y-3 pr-2 scrollbar-thin">
              {logs.length > 0 ? (
                logs.map((log) => (
                  <div key={log.id} className="flex items-start space-x-3 text-sm animate-fade-in font-normal text-zinc-700">
                    <span className="text-[11px] font-mono bg-zinc-100 border border-zinc-200/40 text-zinc-500 px-2 py-0.5 rounded-lg select-none">
                      {log.time}
                    </span>
                    <p className="leading-relaxed">
                      {log.message.includes('หยิบ') ? (
                        <span>
                          หยิบออก <strong className="text-zinc-900">{log.message.split('หยิบ ')[1].split(' ออก')[0]}</strong>{' '}
                          {log.message.split(' ออก')[1]}
                        </span>
                      ) : log.message.includes('เติม') ? (
                        <span>
                          เติมเข้า <strong className="text-zinc-900">{log.message.split('เติม ')[1].split(' เข้า')[0]}</strong>{' '}
                          {log.message.split(' เข้า')[1]}
                        </span>
                      ) : (
                        <span>{log.message}</span>
                      )}
                    </p>
                  </div>
                ))
              ) : (
                <div className="text-center py-8 text-zinc-400 text-xs">
                  ไม่มีบันทึกประวัติการทำงานในระบบ
                </div>
              )}
            </div>
          </div>
        </section>

      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-200/50 bg-white/40 mt-auto py-8">
        <div className="max-w-6xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between text-xs text-zinc-400 space-y-3 sm:space-y-0">
          <p>© 2026 Scrubs Warehouse Systems. All rights reserved.</p>
          <div className="flex space-x-4">
            <span className="hover:text-zinc-600 transition-colors">Vite + React</span>
            <span>•</span>
            <span className="hover:text-zinc-600 transition-colors">Tailwind CSS v4</span>
          </div>
        </div>
      </footer>
    </div>
  )
}

export default App


