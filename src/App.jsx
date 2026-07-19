import { useState, useEffect, useRef } from 'react'

// Get current Thai local time formatted (HH:MM:SS)
const getFormattedTime = () => {
  const now = new Date()
  return now.toTimeString().split(' ')[0]
}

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

  // --- Admin Authentication ---
  const [isAuthenticated, setIsAuthenticated] = useState(() => sessionStorage.getItem('auth') === 'true')

  // --- ESP32 WebSocket & VL53L0X Integration ---
  const [wsIp, setWsIp] = useState(() => localStorage.getItem('wsIp') || '192.168.1.100')
  const [wsStatus, setWsStatus] = useState('DISCONNECTED') // DISCONNECTED, CONNECTING, CONNECTED
  const [sensorData, setSensorData] = useState({
    distance: -1,
    status: 'DISCONNECTED',
    isOk: false,
    ip: 'Offline',
    uptime: 0
  })
  
  const [bindConfig, setBindConfig] = useState(() => {
    const saved = localStorage.getItem('bindConfig')
    return saved ? JSON.parse(saved) : {
      productId: null, // null = manual
      emptyDistance: 250, // mm
      fullDistance: 30, // mm
      maxStock: 150,
      thresholdDistance: 150 // mm
    }
  })

  const [apiLogs, setApiLogs] = useState([])
  const [isSavingConfig, setIsSavingConfig] = useState(false)

  const wsRef = useRef(null)
  const bindConfigRef = useRef(bindConfig)
  const productsRef = useRef(products)

  const [fetchStatus, setFetchStatus] = useState({
    isOnline: false,
    rssi: 0,
    sensorStatus: 'UNKNOWN',
    uptime: 0,
    lineLogs: []
  })

  const lowStockNotifiedRef = useRef({})

  const sendLineNotifyCommand = (message) => {
    if (wsRef.current && wsStatus === 'CONNECTED') {
      const payload = {
        action: "line_notify",
        message: message
      }
      wsRef.current.send(JSON.stringify(payload))
    }
  }

  const checkAndNotifyLowStock = (productId, stock, maxStock, productName) => {
    if (!productId) return
    
    const percent = (stock / maxStock) * 100
    const isLow = percent < 10
    
    if (lowStockNotifiedRef.current[productId] === undefined) {
      lowStockNotifiedRef.current[productId] = false
    }
    
    if (isLow && !lowStockNotifiedRef.current[productId]) {
      const msg = `เตือน: สต็อกสินค้า ${productName.split(' (')[0]} เหลือต่ำกว่า 10% (คงเหลือ ${stock} ชิ้น / ${Math.round(percent)}%)`
      sendLineNotifyCommand(msg)
      lowStockNotifiedRef.current[productId] = true
    } else if (!isLow && lowStockNotifiedRef.current[productId]) {
      const msg = `แจ้งเตือนระบบ: สต็อกสินค้า ${productName.split(' (')[0]} ได้รับการเติมแล้ว (คงเหลือ ${stock} ชิ้น)`
      sendLineNotifyCommand(msg)
      lowStockNotifiedRef.current[productId] = false
    }
  }

  // Poll ESP32 HTTP API status every 3 seconds
  useEffect(() => {
    let intervalId;
    
    const fetchStatusData = async () => {
      if (!wsIp || wsStatus !== 'CONNECTED') {
        setFetchStatus(prev => ({ ...prev, isOnline: false }));
        return;
      }
      
      let cleanIp = wsIp.trim();
      cleanIp = cleanIp.replace(/^ws(s)?:\/\//, '').replace(/\/ws$/, '');
      
      try {
        const response = await fetch(`http://${cleanIp}/api/status`);
        if (response.ok) {
          const data = await response.json();
          setFetchStatus({
            isOnline: true,
            rssi: data.rssi || 0,
            sensorStatus: data.sensor_status || 'UNKNOWN',
            uptime: data.uptime || 0,
            lineLogs: data.line_notifications || []
          });
        } else {
          setFetchStatus(prev => ({ ...prev, isOnline: false }));
        }
      } catch (err) {
        setFetchStatus(prev => ({ ...prev, isOnline: false }));
      }
    };

    fetchStatusData();
    intervalId = setInterval(fetchStatusData, 3000);

    return () => clearInterval(intervalId);
  }, [wsIp, wsStatus]);

  // Fetch activity logs from LittleFS
  const fetchActivityLogs = async () => {
    if (!wsIp || wsStatus !== 'CONNECTED') return
    
    let cleanIp = wsIp.trim()
    cleanIp = cleanIp.replace(/^ws(s)?:\/\//, '').replace(/\/ws$/, '')
    
    try {
      const response = await fetch(`http://${cleanIp}/api/logs`)
      if (response.ok) {
        const data = await response.json()
        setApiLogs(data)
      }
    } catch (err) {
      console.warn("Failed to fetch ESP32 activity logs:", err)
    }
  }

  // Poll activity logs every 5 seconds when online
  useEffect(() => {
    if (!fetchStatus.isOnline) return
    
    fetchActivityLogs()
    const intervalId = setInterval(fetchActivityLogs, 5000)
    
    return () => clearInterval(intervalId)
  }, [fetchStatus.isOnline, wsIp])

  // Fetch config once when the ESP32 becomes online
  useEffect(() => {
    if (!fetchStatus.isOnline) return
    
    const fetchConfig = async () => {
      let cleanIp = wsIp.trim()
      cleanIp = cleanIp.replace(/^ws(s)?:\/\//, '').replace(/\/ws$/, '')
      try {
        const response = await fetch(`http://${cleanIp}/api/config`)
        if (response.ok) {
          const data = await response.json()
          setBindConfig(prev => {
            const updated = {
              ...prev,
              emptyDistance: data.empty_distance ?? prev.emptyDistance,
              fullDistance: data.full_distance ?? prev.fullDistance,
              maxStock: data.max_stock ?? prev.maxStock,
              thresholdDistance: data.threshold_distance ?? prev.thresholdDistance
            }
            localStorage.setItem('bindConfig', JSON.stringify(updated))
            return updated
          })
        }
      } catch (err) {
        console.warn("Failed to fetch config:", err)
      }
    }

    fetchConfig()
  }, [fetchStatus.isOnline, wsIp])

  // Save config back to ESP32 LittleFS
  const handleSaveConfigToEsp = async () => {
    if (!wsIp) return
    
    let cleanIp = wsIp.trim()
    cleanIp = cleanIp.replace(/^ws(s)?:\/\//, '').replace(/\/ws$/, '')
    
    setIsSavingConfig(true)
    try {
      const response = await fetch(`http://${cleanIp}/api/config`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          threshold_distance: bindConfig.thresholdDistance,
          empty_distance: bindConfig.emptyDistance,
          full_distance: bindConfig.fullDistance,
          max_stock: bindConfig.maxStock
        })
      })
      
      if (response.ok) {
        alert('💾 บันทึกการตั้งค่าลงหน่วยความจำ ESP32 (LittleFS) สำเร็จ!')
        fetchActivityLogs()
      } else {
        alert('❌ เกิดข้อผิดพลาดในการบันทึกค่าลงบอร์ด')
      }
    } catch (err) {
      console.error(err)
      alert('❌ ไม่สามารถเชื่อมต่อกับ ESP32 เพื่อบันทึกค่าได้')
    } finally {
      setIsSavingConfig(false)
    }
  }

  // Keep refs up-to-date to prevent stale closures in WebSocket event listeners
  useEffect(() => {
    bindConfigRef.current = bindConfig
    localStorage.setItem('bindConfig', JSON.stringify(bindConfig))
  }, [bindConfig])

  useEffect(() => {
    productsRef.current = products
  }, [products])

  const updateBoundProductStock = (distance, isOk) => {
    if (!isOk || distance < 0) return
    
    const currentConfig = bindConfigRef.current
    const currentProducts = productsRef.current
    const { emptyDistance, fullDistance, maxStock, productId } = currentConfig
    
    if (!productId) return
    
    const range = emptyDistance - fullDistance
    if (range <= 0) return
    
    const currentDiff = emptyDistance - distance
    const ratio = currentDiff / range
    const rawStock = ratio * maxStock
    const calculatedStock = Math.max(0, Math.min(maxStock, Math.round(rawStock)))
    
    const targetProduct = currentProducts.find(p => p.id === productId)
    if (targetProduct) {
      // Check and notify low stock
      checkAndNotifyLowStock(productId, calculatedStock, maxStock, targetProduct.name)

      if (targetProduct.stock !== calculatedStock) {
        const changeType = calculatedStock > targetProduct.stock ? 'เติมเข้า' : 'หยิบออก'
        const diff = Math.abs(calculatedStock - targetProduct.stock)
        const cleanName = targetProduct.name.split(' (')[0]
        
        const newLog = {
          id: Date.now() + Math.random(),
          time: getFormattedTime(),
          message: `🔋 [ฮาร์ดแวร์] เซนเซอร์วัดการ${changeType} ${cleanName} ${diff} ชิ้น (อัปเดตเป็น ${calculatedStock} ชิ้น)`
        }
        setLogs(prev => [newLog, ...prev])
        
        setProducts(prevProducts =>
          prevProducts.map(p => {
            if (p.id === productId) {
              return { ...p, stock: calculatedStock }
            }
            return p
          })
        )
      }
    }
  }

  const handleConnect = () => {
    if (wsStatus === 'CONNECTED' || wsStatus === 'CONNECTING') {
      return
    }
    
    setWsStatus('CONNECTING')
    
    let url = wsIp.trim()
    if (!url.startsWith('ws://') && !url.startsWith('wss://')) {
      url = `ws://${url}`
    }
    if (!url.endsWith('/ws')) {
      url = `${url}/ws`
    }
    
    try {
      const ws = new WebSocket(url)
      wsRef.current = ws
      
      ws.onopen = () => {
        setWsStatus('CONNECTED')
        localStorage.setItem('wsIp', wsIp)
        
        const newLog = {
          id: Date.now() + Math.random(),
          time: getFormattedTime(),
          message: `🔌 เชื่อมต่อ WebSocket กับบอร์ด ESP32 สำเร็จ (${wsIp})`
        }
        setLogs(prev => [newLog, ...prev])
      }
      
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)
          setSensorData(data)
          
          if (data.isOk && data.distance >= 0) {
            updateBoundProductStock(data.distance, data.isOk)
          }
        } catch (err) {
          console.error("Error parsing WebSocket JSON: ", err)
        }
      }
      
      ws.onclose = (event) => {
        setWsStatus('DISCONNECTED')
        setSensorData(prev => ({
          ...prev,
          status: 'DISCONNECTED',
          isOk: false
        }))
        
        const newLog = {
          id: Date.now() + Math.random(),
          time: getFormattedTime(),
          message: `🔌 ตัดการเชื่อมต่อ WebSocket จาก ESP32 (Code: ${event.code})`
        }
        setLogs(prev => [newLog, ...prev])
      }
      
      ws.onerror = (error) => {
        setWsStatus('DISCONNECTED')
        console.error("WebSocket error: ", error)
      }
    } catch (err) {
      setWsStatus('DISCONNECTED')
      console.error("WebSocket connection initiation failed: ", err)
    }
  }

  const handleDisconnect = () => {
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }
    setWsStatus('DISCONNECTED')
    setSensorData({
      distance: -1,
      status: 'DISCONNECTED',
      isOk: false,
      ip: 'Offline',
      uptime: 0
    })
  }

  useEffect(() => {
    // Auto-connect on mount if we have a saved IP that isn't default
    if (wsIp && wsIp !== '192.168.1.1' && wsIp !== '192.168.1.100') {
      const timer = setTimeout(() => {
        handleConnect()
      }, 500)
      return () => clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close()
      }
    }
  }, [])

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

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#f5f5f7] flex items-center justify-center font-sans antialiased px-6">
        <div className="bg-white border border-zinc-200/80 rounded-3xl p-8 max-w-md w-full shadow-lg space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex p-3 bg-zinc-900 text-white rounded-2xl mx-auto shadow-sm">
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
              </svg>
            </div>
            <h2 className="text-2xl font-black tracking-tight text-zinc-900 mt-2">Scrubs Warehouse Admin</h2>
            <p className="text-xs text-zinc-400 font-medium">เข้าสู่ระบบควบคุมคลังสินค้าอัจฉริยะ</p>
          </div>
          
          <form onSubmit={(e) => {
            e.preventDefault()
            const user = e.target.username.value
            const pass = e.target.password.value
            if (user === 'admin' && pass === 'warehouse2026') {
              setIsAuthenticated(true)
              sessionStorage.setItem('auth', 'true')
            } else {
              alert('Username หรือ Password ไม่ถูกต้อง!')
            }
          }} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-500">Username</label>
              <input 
                name="username"
                type="text" 
                required
                placeholder="ระบุ username (admin)"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-sm text-zinc-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-500">Password</label>
              <input 
                name="password"
                type="password" 
                required
                placeholder="ระบุ password"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-sm text-zinc-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            
            <button
              type="submit"
              className="w-full bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl py-3 text-sm font-bold transition-all duration-200 hover:scale-[1.02] active:scale-[0.98] cursor-pointer shadow-sm"
            >
              เข้าสู่ระบบ
            </button>
          </form>
        </div>
      </div>
    )
  }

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

          <div className="flex items-center space-x-4">
            <div className="flex items-center space-x-2">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
              <span className="text-xs font-semibold text-zinc-500">ระบบคลังสินค้าทำงานปกติ</span>
            </div>
            <button
              onClick={() => {
                setIsAuthenticated(false)
                sessionStorage.removeItem('auth')
              }}
              className="text-xs font-semibold text-rose-600 hover:bg-rose-50 border border-rose-200/50 hover:border-rose-300 rounded-xl px-3 py-1.5 transition-colors cursor-pointer select-none"
            >
              ออกจากระบบ
            </button>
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
            const isBound = bindConfig.productId === p.id && wsStatus === 'CONNECTED'
            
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
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-zinc-100 text-zinc-800 border border-zinc-200/50">
                          {p.zone}
                        </span>
                        {isBound && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/80 animate-pulse">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 mr-1"></span>
                            VL53L0X Active
                          </span>
                        )}
                      </div>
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

                  {/* Stock Level Progress Bar */}
                  {(() => {
                    const maxCapacity = p.id === bindConfig.productId ? bindConfig.maxStock : Math.max(p.stock, p.threshold * 1.2)
                    const stockPercent = Math.max(0, Math.min(100, Math.round((p.stock / maxCapacity) * 100)))
                    return (
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[10px] text-zinc-400 font-bold uppercase tracking-wider">
                          <span>ระดับความจุสต็อก</span>
                          <span className={stockPercent < 10 ? 'text-rose-600 font-bold animate-pulse' : 'text-zinc-500'}>
                            {stockPercent}%
                          </span>
                        </div>
                        <div className="h-2.5 w-full bg-zinc-100 rounded-full overflow-hidden border border-zinc-200/40">
                          <div 
                            className={`h-full transition-all duration-500 rounded-full bg-gradient-to-r ${
                              stockPercent >= 50 
                                ? 'from-emerald-500 to-teal-400' 
                                : stockPercent >= 10 
                                  ? 'from-amber-500 to-orange-400' 
                                  : 'from-rose-600 to-pink-500 animate-pulse'
                            }`}
                            style={{ width: `${stockPercent}%` }}
                          ></div>
                        </div>
                      </div>
                    )
                  })()}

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
                    disabled={isBound}
                    className={`w-10 h-10 rounded-full border flex items-center justify-center font-semibold select-none text-lg transition-all duration-200 ${
                      isBound 
                        ? 'bg-zinc-50 border-zinc-150 text-zinc-300 cursor-not-allowed' 
                        : 'border-zinc-200 hover:border-zinc-950 hover:bg-zinc-950 hover:text-white hover:scale-105 active:scale-95 bg-white text-zinc-500'
                    }`}
                    title={isBound ? "ถูกควบคุมโดยฮาร์ดแวร์เซนเซอร์" : "ลดสต็อก"}
                  >
                    －
                  </button>
                  <button
                    onClick={() => handleAdjustStock(p.id, 'increase')}
                    disabled={isBound}
                    className={`w-10 h-10 rounded-full border flex items-center justify-center font-semibold select-none text-lg transition-all duration-200 ${
                      isBound 
                        ? 'bg-zinc-50 border-zinc-150 text-zinc-300 cursor-not-allowed' 
                        : 'border-zinc-200 hover:border-zinc-950 hover:bg-zinc-950 hover:text-white hover:scale-105 active:scale-95 bg-white text-zinc-500'
                    }`}
                    title={isBound ? "ถูกควบคุมโดยฮาร์ดแวร์เซนเซอร์" : "เพิ่มสต็อก"}
                  >
                    ＋
                  </button>
                  {isBound && (
                    <span className="text-[10px] text-indigo-500 font-semibold italic">ควบคุมโดยเซนเซอร์</span>
                  )}
                </div>
              </div>
            )
          })}
        </section>

        {/* Section: Real-time Hardware Integration (VL53L0X) */}
        <section className="bg-white border border-zinc-200/80 rounded-3xl p-8 shadow-sm space-y-6">
          <div className="border-b border-zinc-100 pb-4">
            <h2 className="text-xl font-bold text-zinc-900 flex items-center gap-2">
              <svg className="w-5 h-5 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z" />
              </svg>
              เชื่อมต่อฮาร์ดแวร์ตรวจจับระดับสินค้า (ESP32 + VL53L0X)
            </h2>
            <p className="text-xs text-zinc-400 mt-1">ตั้งค่าการเชื่อมต่อ WebSocket และคาลิเบรตเพื่อคำนวณจำนวนสินค้าในคลังแบบเรียลไทม์</p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            
            {/* Column 1: Connection Configuration */}
            <div className="space-y-4 bg-zinc-50/50 p-6 rounded-2xl border border-zinc-100 flex flex-col justify-between">
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-zinc-800 uppercase tracking-wider">ตั้งค่าการเชื่อมต่อ</h3>
                
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-zinc-500">IP Address ของ ESP32</label>
                  <div className="flex gap-2">
                    <input 
                      type="text" 
                      value={wsIp}
                      onChange={(e) => setWsIp(e.target.value)}
                      placeholder="เช่น 192.168.1.100"
                      disabled={wsStatus === 'CONNECTED' || wsStatus === 'CONNECTING'}
                      className="flex-1 bg-white border border-zinc-200 rounded-xl px-3 py-2 text-sm text-zinc-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:bg-zinc-100 disabled:text-zinc-400"
                    />
                  </div>
                </div>

                <div className="flex justify-between items-center text-xs border-t border-zinc-150/50 pt-3">
                  <span className="text-zinc-500">สถานะ:</span>
                  {wsStatus === 'CONNECTED' ? (
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 mr-1.5 animate-pulse"></span>
                      เชื่อมต่อแล้ว
                    </span>
                  ) : wsStatus === 'CONNECTING' ? (
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                      <span className="w-2 h-2 rounded-full bg-amber-500 mr-1.5 animate-spin border border-t-transparent"></span>
                      กำลังเชื่อมต่อ...
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-zinc-100 text-zinc-600 border border-zinc-200">
                      <span className="w-2 h-2 rounded-full bg-zinc-400 mr-1.5"></span>
                      ยังไม่ได้เชื่อมต่อ
                    </span>
                  )}
                </div>
                
                {wsStatus === 'CONNECTED' && (
                  <div className="space-y-1.5 text-xs text-zinc-500 border-t border-zinc-150/50 pt-3">
                    <div className="flex justify-between">
                      <span>IP ฝั่งบอร์ด:</span>
                      <span className="font-mono text-zinc-700">{sensorData.ip}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Uptime:</span>
                      <span className="text-zinc-700">{sensorData.uptime} วินาที</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-zinc-150/50">
                {wsStatus === 'CONNECTED' || wsStatus === 'CONNECTING' ? (
                  <button
                    onClick={handleDisconnect}
                    className="w-full bg-rose-600 hover:bg-rose-700 text-white rounded-xl py-2.5 text-xs font-bold transition-all duration-205 hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                  >
                    ตัดการเชื่อมต่อ
                  </button>
                ) : (
                  <button
                    onClick={handleConnect}
                    className="w-full bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl py-2.5 text-xs font-bold transition-all duration-205 hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                  >
                    เชื่อมต่อฮาร์ดแวร์
                  </button>
                )}
              </div>
            </div>

            {/* Column 2: Live Visualization */}
            <div className="space-y-4 bg-zinc-50/50 p-6 rounded-2xl border border-zinc-100 flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-bold text-zinc-800 uppercase tracking-wider mb-3">ค่าการวัดสด (Live Data)</h3>
                
                {wsStatus === 'CONNECTED' ? (
                  <div className="space-y-4">
                    {/* Measurement Panel */}
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider block">ระยะห่างเซนเซอร์</span>
                        <span className="text-4xl font-black text-zinc-900 tracking-tight">
                          {sensorData.distance >= 0 ? `${sensorData.distance} ` : '--- '}
                          <span className="text-lg font-bold text-zinc-400">mm</span>
                        </span>
                      </div>
                      
                      {/* Health Indicator */}
                      <div className="text-right">
                        <span className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider block">ความสมบูรณ์</span>
                        {sensorData.status === 'OK' ? (
                          <span className="text-xs font-bold text-emerald-600">🟢 เซนเซอร์ปกติ</span>
                        ) : sensorData.status === 'OUT_OF_RANGE_OR_LOOSE' ? (
                          <span className="text-xs font-bold text-amber-500" title="เซนเซอร์สายหลวม หรืออยู่นอกช่วงระยะการตรวจจับ">⚠️ ตรวจจับไม่ได้/พินหลวม</span>
                        ) : (
                          <span className="text-xs font-bold text-rose-600">❌ เซนเซอร์ขัดข้อง</span>
                        )}
                      </div>
                    </div>

                    {/* Graphic Tank / Stack Visualization */}
                    <div className="space-y-1.5 pt-2">
                      <div className="flex justify-between text-xs text-zinc-400">
                        <span>ระดับพื้นที่เก็บสินค้า</span>
                        <span className="font-semibold text-zinc-700">
                          {(() => {
                            if (sensorData.distance < 0) return '0%';
                            const range = bindConfig.emptyDistance - bindConfig.fullDistance;
                            if (range <= 0) return '0%';
                            const pct = Math.max(0, Math.min(100, Math.round(((bindConfig.emptyDistance - sensorData.distance) / range) * 100)));
                            return `${pct}%`;
                          })()}
                        </span>
                      </div>
                      <div className="h-6 w-full bg-zinc-200 rounded-lg overflow-hidden border border-zinc-350/40 relative">
                        <div 
                          className="h-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all duration-300"
                          style={{
                            width: `${(() => {
                              if (sensorData.distance < 0) return 0;
                              const range = bindConfig.emptyDistance - bindConfig.fullDistance;
                              if (range <= 0) return 0;
                              return Math.max(0, Math.min(100, Math.round(((bindConfig.emptyDistance - sensorData.distance) / range) * 100)));
                            })()}%`
                          }}
                        ></div>
                        <div className="absolute inset-0 flex items-center justify-center text-[10px] font-bold text-zinc-800/80 mix-blend-difference select-none pointer-events-none">
                          {sensorData.distance >= 0 ? `${sensorData.distance} mm (${bindConfig.fullDistance} - ${bindConfig.emptyDistance} mm)` : 'ยังไม่มีค่าข้อมูล'}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-8 text-zinc-400 text-center space-y-2">
                    <svg className="w-10 h-10 text-zinc-300 animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071a10.5 10.5 0 0114.142 0M1.414 1.414l21.213 21.213" />
                    </svg>
                    <span className="text-xs">โปรดเชื่อมต่อฮาร์ดแวร์เพื่อดูระดับระยะห่างสด</span>
                  </div>
                )}
              </div>
              
              <div className="text-[10px] text-zinc-400 border-t border-zinc-150/50 pt-3">
                {sensorData.status === 'OUT_OF_RANGE_OR_LOOSE' && (
                  <p className="text-amber-600 bg-amber-50 p-2 rounded-lg border border-amber-100 font-medium">
                    ⚠️ คำแนะนำ: ระยะวัดหลุดออกนอกช่วง (ต่ำกว่า {bindConfig.fullDistance}mm หรือสูงกว่า {bindConfig.emptyDistance}mm) หรือสายเชื่อมเซนเซอร์ที่บอร์ด ESP32 อาจหลวม
                  </p>
                )}
                {sensorData.status === 'SENSOR_ERROR' && (
                  <p className="text-rose-600 bg-rose-50 p-2 rounded-lg border border-rose-100 font-medium">
                    ❌ คำแนะนำ: ESP32 เชื่อมต่อไปยังตัวเซนเซอร์ VL53L0X ล้มเหลว โปรดตรวจสอบพิน SDA (21) และ SCL (22) บนบอร์ด
                  </p>
                )}
                {wsStatus === 'CONNECTED' && sensorData.status === 'OK' && (
                  <p className="text-indigo-600 font-medium bg-indigo-50/50 p-2 rounded-lg border border-indigo-100">
                    🟢 ข้อมูลกำลังอัปเดตแบบเรียลไทม์ส่งตรงจาก ESP32 ทุกๆ 500ms
                  </p>
                )}
              </div>
            </div>

            {/* Column 3: Calibration & Binding */}
            <div className="space-y-4 bg-zinc-50/50 p-6 rounded-2xl border border-zinc-100">
              <h3 className="text-sm font-bold text-zinc-800 uppercase tracking-wider">ผูกมัดและสอบเทียบ</h3>
              
              {/* Product selector dropdown */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-500">ผูกกับช่องสต็อกสินค้า</label>
                <select
                  value={bindConfig.productId || ''}
                  onChange={(e) => {
                    const id = e.target.value ? parseInt(e.target.value) : null;
                    const selectedProd = products.find(p => p.id === id);
                    setBindConfig(prev => ({
                      ...prev,
                      productId: id,
                      maxStock: selectedProd ? Math.round(selectedProd.threshold * 1.2) : prev.maxStock
                    }))
                  }}
                  className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 text-xs text-zinc-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="">❌ ไม่ผูกมัด (ควบคุมด้วยตนเอง)</option>
                  {products.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.emoji.slice(-2)} {p.name.split(' (')[0]} ({p.zone})
                    </option>
                  ))}
                </select>
              </div>

              {/* Calibration Fields */}
              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-zinc-400 uppercase">ระยะของหมด (Empty)</label>
                  <div className="flex gap-1.5 items-center">
                    <input 
                      type="number"
                      value={bindConfig.emptyDistance}
                      onChange={(e) => setBindConfig(prev => ({ ...prev, emptyDistance: Math.max(0, parseInt(e.target.value) || 0) }))}
                      className="w-full bg-white border border-zinc-200 rounded-xl px-2 py-1.5 text-xs text-zinc-900 text-center font-semibold"
                    />
                    <span className="text-[10px] font-semibold text-zinc-400">mm</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-zinc-400 uppercase">ระยะของเต็ม (Full)</label>
                  <div className="flex gap-1.5 items-center">
                    <input 
                      type="number"
                      value={bindConfig.fullDistance}
                      onChange={(e) => setBindConfig(prev => ({ ...prev, fullDistance: Math.max(0, parseInt(e.target.value) || 0) }))}
                      className="w-full bg-white border border-zinc-200 rounded-xl px-2 py-1.5 text-xs text-zinc-900 text-center font-semibold"
                    />
                    <span className="text-[10px] font-semibold text-zinc-400">mm</span>
                  </div>
                </div>
              </div>

              {/* Max Stock Input */}
              <div className="space-y-1 pt-1.5">
                <label className="text-[10px] font-bold text-zinc-400 uppercase">จำนวนสต็อกสูงสุด (Max Capacity)</label>
                <div className="flex gap-1.5 items-center">
                  <input 
                    type="number"
                    value={bindConfig.maxStock}
                    onChange={(e) => setBindConfig(prev => ({ ...prev, maxStock: Math.max(1, parseInt(e.target.value) || 1) }))}
                    className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-1.5 text-xs text-zinc-900 font-semibold"
                  />
                  <span className="text-[10px] font-semibold text-zinc-400">ชิ้น</span>
                </div>
              </div>

              {/* Threshold Distance Input (Reorder Point) */}
              <div className="space-y-1 pt-1.5">
                <label className="text-[10px] font-bold text-zinc-400 uppercase">ระยะแจ้งเตือนวิกฤต (Threshold Distance)</label>
                <div className="flex gap-1.5 items-center">
                  <input 
                    type="number"
                    value={bindConfig.thresholdDistance}
                    onChange={(e) => setBindConfig(prev => ({ ...prev, thresholdDistance: Math.max(1, parseInt(e.target.value) || 1) }))}
                    className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-1.5 text-xs text-zinc-900 font-semibold"
                  />
                  <span className="text-[10px] font-semibold text-zinc-400">mm</span>
                </div>
              </div>

              {/* Save Config Button */}
              <button
                onClick={handleSaveConfigToEsp}
                disabled={isSavingConfig || !fetchStatus.isOnline}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl py-2.5 text-xs font-bold transition-all duration-200 hover:scale-[1.02] active:scale-[0.98] cursor-pointer mt-2 disabled:bg-zinc-300 disabled:cursor-not-allowed select-none"
              >
                {isSavingConfig ? '💾 กำลังบันทึก...' : '💾 บันทึกลง ESP32 (LittleFS)'}
              </button>

              {/* Auto calibration buttons using current measured distance */}
              {wsStatus === 'CONNECTED' && sensorData.distance >= 0 && (
                <div className="grid grid-cols-2 gap-2 pt-3 border-t border-zinc-150/50 mt-3">
                  <button
                    onClick={() => {
                      setBindConfig(prev => ({ ...prev, emptyDistance: sensorData.distance }));
                      const newLog = {
                        id: Date.now() + Math.random(),
                        time: getFormattedTime(),
                        message: `⚙️ ตั้งค่าระยะว่าง (Empty Distance) เป็น ${sensorData.distance} mm`
                      }
                      setLogs(prev => [newLog, ...prev]);
                    }}
                    className="bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded-xl py-2 text-[10px] font-bold transition-colors cursor-pointer text-center"
                    title="ใช้ระยะทางที่วัดได้ขณะนี้เซ็ตเป็นระยะของหมดตู้"
                  >
                    Set as Empty
                  </button>
                  <button
                    onClick={() => {
                      setBindConfig(prev => ({ ...prev, fullDistance: sensorData.distance }));
                      const newLog = {
                        id: Date.now() + Math.random(),
                        time: getFormattedTime(),
                        message: `⚙️ ตั้งค่าระยะเต็ม (Full Distance) เป็น ${sensorData.distance} mm`
                      }
                      setLogs(prev => [newLog, ...prev]);
                    }}
                    className="bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded-xl py-2 text-[10px] font-bold transition-colors cursor-pointer text-center"
                    title="ใช้ระยะทางที่วัดได้ขณะนี้เซ็ตเป็นระยะของเต็มตู้"
                  >
                    Set as Full
                  </button>
                </div>
              )}
            </div>

          </div>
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

            {/* System Status (Online/Offline via HTTP Fetch) */}
            <div className="bg-zinc-50 p-4 rounded-2xl border border-zinc-100 space-y-3">
              <span className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider block">System Status (ESP32)</span>
              <div className="flex justify-between items-center text-xs text-zinc-500">
                <span>การเชื่อมต่อ HTTP:</span>
                {fetchStatus.isOnline ? (
                  <span className="font-bold text-emerald-600 flex items-center">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1 animate-pulse"></span>
                    Online
                  </span>
                ) : (
                  <span className="font-bold text-rose-600 flex items-center">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 mr-1"></span>
                    Offline
                  </span>
                )}
              </div>
              {fetchStatus.isOnline && (
                <div className="text-[11px] text-zinc-500 space-y-1 border-t border-zinc-150/40 pt-2 mt-2">
                  <div className="flex justify-between">
                    <span>สัญญาณ Wi-Fi:</span>
                    <span className="font-semibold text-zinc-700">{fetchStatus.rssi} dBm</span>
                  </div>
                  <div className="flex justify-between">
                    <span>สถานะเซนเซอร์:</span>
                    <span className={`font-semibold ${fetchStatus.sensorStatus === 'OK' ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {fetchStatus.sensorStatus}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Uptime ระบบ:</span>
                    <span className="font-semibold text-zinc-700">{fetchStatus.uptime} วินาที</span>
                  </div>
                </div>
              )}
            </div>

            {/* LINE Notification Logs */}
            <div className="bg-zinc-50 p-4 rounded-2xl border border-zinc-100 space-y-3">
              <span className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider block">LINE Logs (ประวัติแจ้งเตือนล่าสุด)</span>
              <div className="space-y-2 max-h-[120px] overflow-y-auto pr-1">
                {fetchStatus.lineLogs.length > 0 ? (
                  fetchStatus.lineLogs.slice().reverse().map((lineLog, idx) => (
                    <div key={idx} className="text-[11px] bg-white border border-zinc-200/50 p-2 rounded-xl space-y-1">
                      <div className="flex justify-between text-[9px] text-zinc-400 font-mono">
                        <span>Uptime: {lineLog.timestamp}s</span>
                        <span className="text-indigo-500 font-bold">LINE Bot</span>
                      </div>
                      <p className="text-zinc-700 leading-tight">{lineLog.message}</p>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-4 text-[10px] text-zinc-400">
                    ไม่มีประวัติการส่งแจ้งเตือน LINE
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Columns: ESP32 LittleFS Logs Table */}
          <div className="md:col-span-2 space-y-6 flex flex-col justify-between">
            <div className="flex justify-between items-center pb-2 border-b border-zinc-100">
              <div>
                <h3 className="text-lg font-bold text-zinc-900">ประวัติกิจกรรมบอร์ด (ESP32 LittleFS)</h3>
                <p className="text-xs text-zinc-400">บันทึกกิจกรรมและเหตุการณ์สำคัญที่เซฟลงในหน่วยความจำแฟลช</p>
              </div>
              <button
                onClick={fetchActivityLogs}
                className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 px-3 py-1.5 rounded-xl hover:bg-zinc-50 border border-zinc-200/60 hover:border-zinc-300 transition-all duration-200 active:scale-95 select-none bg-white cursor-pointer"
              >
                ดึงข้อมูลล่าสุด
              </button>
            </div>

            {/* Log Table */}
            <div className="overflow-x-auto max-h-[220px] overflow-y-auto pr-1">
              <table className="min-w-full divide-y divide-zinc-200 text-sm">
                <thead>
                  <tr className="text-left text-xs font-bold text-zinc-400 uppercase tracking-wider">
                    <th className="pb-3 pr-4 font-bold">เวลาบอร์ด (Uptime)</th>
                    <th className="pb-3 px-4 font-bold">กิจกรรมการทำงาน</th>
                    <th className="pb-3 pl-4 font-bold">ผู้สั่งการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {apiLogs.length > 0 ? (
                    apiLogs.slice().reverse().map((log, index) => (
                      <tr key={index} className="hover:bg-zinc-50/50 transition-colors">
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <span className="font-mono text-xs bg-zinc-100 text-zinc-600 px-2 py-0.5 rounded-lg border border-zinc-200/40">
                            {log.timestamp}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-zinc-700 font-medium">{log.event}</td>
                        <td className="py-3 pl-4 whitespace-nowrap">
                          {log.source === 'Manual' ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              👤 Manual
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              🔋 Hardware
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3} className="text-center py-8 text-zinc-400 text-xs">
                        ไม่มีบันทึกประวัติการทำงานใน LittleFS (หรือบอร์ดออฟไลน์)
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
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


