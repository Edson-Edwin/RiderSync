package com.ridersync.performancefixture

import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Debug
import android.os.Process
import android.os.SystemClock
import android.view.WindowManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(engine: FlutterEngine) {
        super.configureFlutterEngine(engine)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val battery = getSystemService(BATTERY_SERVICE) as BatteryManager
        val report = File(getExternalFilesDir(null), "replay.jsonl")
        MethodChannel(engine.dartExecutor.binaryMessenger, "offline.replay").setMethodCallHandler { call, result ->
            when (call.method) {
                "start" -> {
                    report.writeText("")
                    result.success(intent.getBooleanExtra("smoke", false))
                }
                "power" -> {
                    val state = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
                    result.success(mapOf(
                        "plug" to state?.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1),
                        "charge" to battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER),
                        "current" to battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW),
                        "cpu" to Process.getElapsedCpuTime(),
                        "time" to SystemClock.elapsedRealtime()
                    ))
                }
                "memory" -> result.success(Debug.getPss())
                "record" -> {
                    report.appendText(call.arguments.toString() + "\n")
                    result.success(null)
                }
                "finish" -> {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
    }
}
