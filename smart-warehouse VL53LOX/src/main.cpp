#include <Arduino.h>
#include <WiFi.h>
#include <ESPAsyncWebServer.h>
#include <AsyncTCP.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <Adafruit_VL53L0X.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <LittleFS.h>
#include <esp_task_wdt.h>
#include <vector>

// ==========================================
// 🔴 โปรดระบุชื่อ Wi-Fi และรหัสผ่านของคุณตรงนี้
// ==========================================
#define WIFI_SSID     "3bb_2.4GHz"
#define WIFI_PASSWORD "12345678"

// ==========================================
// 🔴 ตั้งค่า LINE Messaging API Credentials
// ==========================================
#define LINE_CHANNEL_ACCESS_TOKEN "PzbY2OX8RBbi3Iqm3YhZJvcEpAlPxlL0B0pnOuqJHYu5w3BG7GtPT3b7rUpevba5ZcTLwnXPz9ecd8MFyAyuJilBZU+qiqMDJhaFvRGCIRr7hDG8O5zkMZ8CnCrJFC+Fmxr2kvstSbzjExwTLcZZdwdB04t89/1O/w1cDnyilFU="
#define LINE_USER_ID  "Uf187bef05add09ccf87dff1a90b1a86f"

// พอร์ตของ WebSocket / HTTP Server
#define WS_PORT 80

// Watchdog Timeout (วินาที)
#define WDT_TIMEOUT 30

// ช่วงเวลาส่งข้อมูลและ Cooldown ของ LINE Alert
const long SENSOR_INTERVAL = 500;         // ms
const unsigned long NOTIFY_COOLDOWN = 600000UL; // 10 นาที

// --------------------------------------------------
// โครงสร้างการตั้งค่าที่โหลดจาก LittleFS
// --------------------------------------------------
struct Config {
  int    thresholdDistance; // ระยะ (mm) ที่ถือว่าสต็อกวิกฤต
  int    emptyDistance;     // ระยะ (mm) เมื่อชั้นว่าง (สต็อก = 0)
  int    fullDistance;      // ระยะ (mm) เมื่อชั้นเต็ม (สต็อก = maxStock)
  int    maxStock;          // ปริมาณสต็อกสูงสุด (ชิ้น)
};

Config cfg = { 150, 250, 30, 150 };   // ค่า default — จะถูกทับด้วย LittleFS ถ้ามีไฟล์

// --------------------------------------------------
// State ของระบบ
// --------------------------------------------------
Adafruit_VL53L0X lox;
AsyncWebServer   server(WS_PORT);
AsyncWebSocket   ws("/ws");

bool         sensorReady        = false;
unsigned long lastSensorTime    = 0;
unsigned long lastWiFiCheck     = 0;
unsigned long wifiDisconnectAt  = 0;        // เวลาที่ Wi-Fi หลุดครั้งล่าสุด

// LINE Notification debounce
unsigned long lastNotifyTime    = 0;
bool          prevSensorError   = false;    // latch ป้องกัน spam

// --------------------------------------------------
// Activity Log (เก็บใน RAM + เขียน LittleFS)
// --------------------------------------------------
struct ActivityEntry {
  String timestamp;  // uptime เป็นวินาที
  String event;
  String source;     // "Hardware" หรือ "Manual"
};
std::vector<ActivityEntry> activityLog;
const size_t MAX_ACTIVITY = 20;

void appendActivity(String event, String source = "Hardware") {
  ActivityEntry e;
  e.timestamp = String(millis() / 1000) + "s";
  e.event     = event;
  e.source    = source;
  activityLog.push_back(e);
  if (activityLog.size() > MAX_ACTIVITY) {
    activityLog.erase(activityLog.begin());
  }
  // เขียนลง LittleFS
  File f = LittleFS.open("/log.json", "w");
  if (f) {
    JsonDocument doc;
    JsonArray arr = doc.to<JsonArray>();
    for (const auto& ent : activityLog) {
      JsonObject o = arr.add<JsonObject>();
      o["t"] = ent.timestamp;
      o["e"] = ent.event;
      o["s"] = ent.source;
    }
    serializeJson(doc, f);
    f.close();
  }
}

// --------------------------------------------------
// LINE Log (ใน RAM)
// --------------------------------------------------
struct LineLog {
  uint32_t timestamp;
  String   message;
};
std::vector<LineLog> lineLogs;
const size_t MAX_LINE_LOGS = 5;

void addLineLog(String msg) {
  LineLog l;
  l.timestamp = millis() / 1000;
  l.message   = msg;
  lineLogs.push_back(l);
  if (lineLogs.size() > MAX_LINE_LOGS) lineLogs.erase(lineLogs.begin());
}

// --------------------------------------------------
// LittleFS — โหลด / บันทึก Config
// --------------------------------------------------
void loadConfig() {
  if (!LittleFS.exists("/config.json")) {
    Serial.println("⚙️  ไม่พบ config.json — ใช้ค่า default แล้วสร้างไฟล์ใหม่");
    return; // saveConfig() จะถูกเรียกหลัง setup
  }
  File f = LittleFS.open("/config.json", "r");
  if (!f) { Serial.println("❌ เปิด config.json ไม่ได้"); return; }
  JsonDocument doc;
  if (!deserializeJson(doc, f)) {
    cfg.thresholdDistance = doc["threshold_distance"] | cfg.thresholdDistance;
    cfg.emptyDistance     = doc["empty_distance"]     | cfg.emptyDistance;
    cfg.fullDistance      = doc["full_distance"]      | cfg.fullDistance;
    cfg.maxStock          = doc["max_stock"]          | cfg.maxStock;
    Serial.println("✅ โหลด Config จาก LittleFS สำเร็จ");
  }
  f.close();
}

void saveConfig() {
  File f = LittleFS.open("/config.json", "w");
  if (!f) { Serial.println("❌ เขียน config.json ไม่ได้"); return; }
  JsonDocument doc;
  doc["threshold_distance"] = cfg.thresholdDistance;
  doc["empty_distance"]     = cfg.emptyDistance;
  doc["full_distance"]      = cfg.fullDistance;
  doc["max_stock"]          = cfg.maxStock;
  serializeJson(doc, f);
  f.close();
  Serial.println("💾 บันทึก Config ลง LittleFS สำเร็จ");
}

void loadActivityLog() {
  if (!LittleFS.exists("/log.json")) return;
  File f = LittleFS.open("/log.json", "r");
  if (!f) return;
  JsonDocument doc;
  if (!deserializeJson(doc, f)) {
    JsonArray arr = doc.as<JsonArray>();
    for (JsonObject o : arr) {
      ActivityEntry e;
      e.timestamp = o["t"].as<String>();
      e.event     = o["e"].as<String>();
      e.source    = o["s"].as<String>();
      activityLog.push_back(e);
    }
    Serial.printf("📋 โหลด Activity Log จาก LittleFS (%d รายการ)\n", activityLog.size());
  }
  f.close();
}

// --------------------------------------------------
// LINE Notification — พร้อม Debounce 10 นาที
// --------------------------------------------------
bool tryNotify(String msg) {
  unsigned long now = millis();
  if (now - lastNotifyTime < NOTIFY_COOLDOWN) {
    Serial.printf("🔕 LINE Cooldown เหลือ %.0f วินาที — ข้ามการแจ้งเตือน\n",
                  (NOTIFY_COOLDOWN - (now - lastNotifyTime)) / 1000.0);
    return false;
  }
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("❌ ส่ง LINE ไม่ได้: WiFi หลุด");
    return false;
  }

  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  http.begin(client, "https://api.line.me/v2/bot/message/push");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Authorization", "Bearer " + String(LINE_CHANNEL_ACCESS_TOKEN));

  JsonDocument doc;
  doc["to"] = LINE_USER_ID;
  JsonArray messages = doc["messages"].to<JsonArray>();
  JsonObject msgObj  = messages.add<JsonObject>();
  msgObj["type"] = "text";
  msgObj["text"] = "[Scrub Warehouse] " + msg;

  String payload;
  serializeJson(doc, payload);

  Serial.println("📤 ส่ง LINE: " + msg);
  int code = http.POST(payload);
  http.end();

  if (code > 0) {
    lastNotifyTime = now;
    addLineLog("[Scrub Warehouse] " + msg);
    appendActivity("LINE Alert: " + msg, "Hardware");
    return true;
  }
  Serial.printf("❌ LINE Error: %d\n", code);
  return false;
}

// --------------------------------------------------
// Sensor Init
// --------------------------------------------------
bool initSensor() {
  Serial.println("🔍 กำลังเริ่มต้น VL53L0X...");
  if (!lox.begin()) {
    Serial.println("❌ ไม่พบเซนเซอร์ VL53L0X (SDA=21, SCL=22)");
    return false;
  }
  Serial.println("✅ VL53L0X พร้อมใช้งาน");
  return true;
}

// --------------------------------------------------
// WebSocket Events
// --------------------------------------------------
void onWsEvent(AsyncWebSocket *server, AsyncWebSocketClient *client,
               AwsEventType type, void *arg, uint8_t *data, size_t len) {
  switch (type) {
    case WS_EVT_CONNECT: {
      Serial.printf("🔌 WS Client #%u จาก %s\n", client->id(),
                    client->remoteIP().toString().c_str());
      JsonDocument doc;
      doc["distance"]  = -1;
      doc["status"]    = sensorReady ? "OK" : "SENSOR_ERROR";
      doc["isOk"]      = sensorReady;
      doc["ip"]        = WiFi.localIP().toString();
      doc["uptime"]    = millis() / 1000;
      doc["threshold"] = cfg.thresholdDistance;
      String out; serializeJson(doc, out);
      client->text(out);
      break;
    }
    case WS_EVT_DISCONNECT:
      Serial.printf("❌ WS Client #%u ตัดการเชื่อมต่อ\n", client->id());
      break;
    case WS_EVT_DATA: {
      AwsFrameInfo *info = (AwsFrameInfo*)arg;
      if (info->final && info->index == 0 && info->len == len && info->opcode == WS_TEXT) {
        data[len] = 0;
        JsonDocument doc;
        if (!deserializeJson(doc, (char*)data)) {
          if (doc["action"].is<const char*>() && String(doc["action"].as<const char*>()) == "line_notify") {
            tryNotify(doc["message"].as<String>());
          }
        }
      }
      break;
    }
    default: break;
  }
}

// --------------------------------------------------
// Helper: CORS Response wrapper
// --------------------------------------------------
void sendJson(AsyncWebServerRequest *req, int code, String body) {
  AsyncWebServerResponse *r = req->beginResponse(code, "application/json", body);
  r->addHeader("Access-Control-Allow-Origin",  "*");
  r->addHeader("Access-Control-Allow-Headers", "Content-Type");
  req->send(r);
}

void allowCors(AsyncWebServerRequest *req) {
  AsyncWebServerResponse *r = req->beginResponse(204);
  r->addHeader("Access-Control-Allow-Origin",  "*");
  r->addHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  r->addHeader("Access-Control-Allow-Headers", "Content-Type");
  req->send(r);
}

// --------------------------------------------------
// Setup
// --------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n==========================================");
  Serial.println("  Smart Warehouse v2.0 — Starting Up");
  Serial.println("==========================================");

  // Watchdog Timer (ใช้ฟังก์ชัน esp_task_wdt_init เพื่อรองรับ Arduino ESP32 Core v2.x และ v3.x)
  esp_task_wdt_init(WDT_TIMEOUT, true);
  esp_task_wdt_add(NULL);
  Serial.printf("🐕 WDT ตั้งค่าเรียบร้อย (timeout=%ds)\n", WDT_TIMEOUT);

  // LittleFS
  if (!LittleFS.begin(true)) {
    Serial.println("❌ LittleFS Mount ล้มเหลว!");
  } else {
    Serial.println("✅ LittleFS พร้อมใช้งาน");
    loadConfig();
    loadActivityLog();
    saveConfig(); // เขียนค่า default ถ้ายังไม่มีไฟล์
  }

  // Sensor
  sensorReady = initSensor();

  // WiFi
  Serial.printf("📶 เชื่อมต่อ Wi-Fi: %s\n", WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  int att = 0;
  while (WiFi.status() != WL_CONNECTED && att < 30) {
    delay(1000); Serial.print("."); att++;
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n🎉 Wi-Fi OK — IP: %s\n", WiFi.localIP().toString().c_str());
    wifiDisconnectAt = 0;
  } else {
    Serial.println("\n⚠️  Wi-Fi ไม่ได้เชื่อมต่อ (Offline mode)");
    wifiDisconnectAt = millis();
  }

  // WebSocket
  ws.onEvent(onWsEvent);
  server.addHandler(&ws);

  // ─── API: GET /api/status ───────────────────────────────────────────────
  server.on("/api/status", HTTP_GET, [](AsyncWebServerRequest *req) {
    JsonDocument doc;
    doc["wifi_status"]   = WiFi.status() == WL_CONNECTED ? "CONNECTED" : "DISCONNECTED";
    doc["rssi"]          = WiFi.RSSI();
    doc["sensor_status"] = sensorReady ? "OK" : "SENSOR_ERROR";
    doc["uptime"]        = millis() / 1000;
    JsonArray la = doc["line_notifications"].to<JsonArray>();
    for (const auto& l : lineLogs) {
      JsonObject o = la.add<JsonObject>();
      o["timestamp"] = l.timestamp; o["message"] = l.message;
    }
    String body; serializeJson(doc, body);
    sendJson(req, 200, body);
  });
  server.on("/api/status", HTTP_OPTIONS, [](AsyncWebServerRequest *req){ allowCors(req); });

  // ─── API: GET /api/config ───────────────────────────────────────────────
  server.on("/api/config", HTTP_GET, [](AsyncWebServerRequest *req) {
    JsonDocument doc;
    doc["threshold_distance"] = cfg.thresholdDistance;
    doc["empty_distance"]     = cfg.emptyDistance;
    doc["full_distance"]      = cfg.fullDistance;
    doc["max_stock"]          = cfg.maxStock;
    String body; serializeJson(doc, body);
    sendJson(req, 200, body);
  });
  server.on("/api/config", HTTP_OPTIONS, [](AsyncWebServerRequest *req){ allowCors(req); });

  // ─── API: POST /api/config ──────────────────────────────────────────────
  // Body-handler ใช้ AsyncCallbackJsonWebHandler สำหรับ body parsing
  // ทำผ่าน onRequestBody เพื่อรองรับ AsyncWebServer ดั้งเดิม
  server.on("/api/config", HTTP_POST,
    // onRequest (empty — ให้ onBody ทำงาน)
    [](AsyncWebServerRequest *req) {},
    // onUpload (not used)
    NULL,
    // onBody
    [](AsyncWebServerRequest *req, uint8_t *data, size_t len, size_t index, size_t total) {
      if (index + len == total) {  // รับครบแล้ว
        data[len] = 0;
        JsonDocument doc;
        if (!deserializeJson(doc, (char*)data)) {
          cfg.thresholdDistance = doc["threshold_distance"] | cfg.thresholdDistance;
          cfg.emptyDistance     = doc["empty_distance"]     | cfg.emptyDistance;
          cfg.fullDistance      = doc["full_distance"]      | cfg.fullDistance;
          cfg.maxStock          = doc["max_stock"]          | cfg.maxStock;
          saveConfig();
          appendActivity("Config อัปเดต — threshold=" + String(cfg.thresholdDistance) +
                         " empty=" + String(cfg.emptyDistance) +
                         " full=" + String(cfg.fullDistance) +
                         " maxStock=" + String(cfg.maxStock), "Manual");
          sendJson(req, 200, "{\"ok\":true}");
        } else {
          sendJson(req, 400, "{\"ok\":false,\"error\":\"Invalid JSON\"}");
        }
      }
    }
  );

  // ─── API: GET /api/logs ─────────────────────────────────────────────────
  server.on("/api/logs", HTTP_GET, [](AsyncWebServerRequest *req) {
    JsonDocument doc;
    JsonArray arr = doc.to<JsonArray>();
    for (const auto& e : activityLog) {
      JsonObject o = arr.add<JsonObject>();
      o["timestamp"] = e.timestamp;
      o["event"]     = e.event;
      o["source"]    = e.source;
    }
    String body; serializeJson(doc, body);
    sendJson(req, 200, body);
  });
  server.on("/api/logs", HTTP_OPTIONS, [](AsyncWebServerRequest *req){ allowCors(req); });

  server.begin();
  Serial.println("🚀 HTTP + WebSocket Server เริ่มทำงานบนพอร์ต " + String(WS_PORT));
  appendActivity("ระบบเริ่มต้นทำงาน (Boot)", "Hardware");
}

// --------------------------------------------------
// Loop
// --------------------------------------------------
void loop() {
  esp_task_wdt_reset(); // Kick Watchdog

  ws.cleanupClients();

  // ─── Wi-Fi Auto-Reconnect ─────────────────────────────────────────────
  if (WiFi.status() != WL_CONNECTED) {
    unsigned long now = millis();
    if (wifiDisconnectAt == 0) {
      wifiDisconnectAt = now;
      Serial.println("⚠️  Wi-Fi หลุด — บันทึกเวลา");
    }
    // พยายาม reconnect ทุก 10 วินาที
    if (now - lastWiFiCheck > 10000) {
      lastWiFiCheck = now;
      Serial.println("🔄 พยายาม reconnect Wi-Fi...");
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    // ถ้าหลุดเกิน 60 วินาที → restart
    if (now - wifiDisconnectAt > 60000) {
      Serial.println("🔁 Wi-Fi หลุดเกิน 60s → ESP.restart()");
      appendActivity("ESP restart เพราะ Wi-Fi หลุดเกิน 60 วินาที", "Hardware");
      delay(500);
      ESP.restart();
    }
  } else {
    if (wifiDisconnectAt != 0) {
      Serial.printf("✅ Wi-Fi กลับมาแล้ว — IP: %s\n", WiFi.localIP().toString().c_str());
      wifiDisconnectAt = 0;
      lastWiFiCheck    = 0;
    }
  }

  // ─── Sensor Read & Broadcast ─────────────────────────────────────────
  unsigned long now = millis();
  if (now - lastSensorTime >= SENSOR_INTERVAL) {
    lastSensorTime = now;

    // ลองเริ่มเซนเซอร์ใหม่ถ้ายังไม่พร้อม
    if (!sensorReady) sensorReady = initSensor();

    int    distance  = -1;
    bool   isOk      = false;
    String statusStr = "SENSOR_ERROR";

    if (sensorReady) {
      VL53L0X_RangingMeasurementData_t measure;
      lox.rangingTest(&measure, false);
      if (measure.RangeStatus != 4) {
        distance  = measure.RangeMilliMeter;
        isOk      = true;
        statusStr = "OK";
      } else {
        statusStr = "OUT_OF_RANGE_OR_LOOSE";
      }
    }

    // ─── คำนวณ % Stock และเปรียบเทียบ Threshold ───────────────────────
    int stockPercent = 0;
    if (isOk) {
      int range = cfg.emptyDistance - cfg.fullDistance;
      if (range > 0) {
        int diff = cfg.emptyDistance - distance;
        stockPercent = constrain((int)((float)diff / range * 100), 0, 100);
      }
    }

    // Threshold: ถ้า % Stock < 10% → แจ้งเตือน LINE (พร้อม Debounce)
    if (isOk && stockPercent < 10) {
      tryNotify("สต็อกวิกฤต! เหลือเพียง " + String(stockPercent) +
                "% (ระยะ: " + String(distance) + " mm) — โปรดเติมสินค้า");
    }

    // Sensor error notification
    bool sensorErr = (!sensorReady || statusStr == "SENSOR_ERROR" || statusStr == "OUT_OF_RANGE_OR_LOOSE");
    if (sensorErr && !prevSensorError) {
      tryNotify("แจ้งเตือนระบบ: เซนเซอร์ผิดปกติ (" + statusStr + ") — โปรดตรวจฮาร์ดแวร์");
      prevSensorError = true;
    } else if (!sensorErr && prevSensorError) {
      tryNotify("แจ้งเตือนระบบ: เซนเซอร์กลับมาปกติแล้ว");
      prevSensorError = false;
    }

    // ─── Broadcast WebSocket ──────────────────────────────────────────
    JsonDocument doc;
    doc["distance"]      = distance;
    doc["status"]        = statusStr;
    doc["isOk"]          = isOk;
    doc["stockPercent"]  = stockPercent;
    doc["threshold"]     = cfg.thresholdDistance;
    doc["emptyDistance"] = cfg.emptyDistance;
    doc["fullDistance"]  = cfg.fullDistance;
    doc["maxStock"]      = cfg.maxStock;
    doc["ip"]            = WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : "Offline";
    doc["uptime"]        = millis() / 1000;

    String jsonStr;
    serializeJson(doc, jsonStr);
    ws.textAll(jsonStr);
  }
}