package com.ridersync.auth.service;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.List;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;

class AdminAnalyticsHealthTest {
    @Test void oneDashboardDistinguishesSuccessClientErrorFailureAndTimeout() throws Exception {
        var env=new MockEnvironment();
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()) {
            server.setExecutor(pool);
            server.createContext("/",exchange->{
                String path=exchange.getRequestURI().getPath();
                if(path.equals("/slow")) {
                    try { Thread.sleep(2400); } catch(InterruptedException stop) { Thread.currentThread().interrupt(); }
                }
                try { exchange.sendResponseHeaders(path.equals("/down")?503:path.equals("/missing")?404:200,-1); }
                finally { exchange.close(); }
            });
            server.start();
            String origin="http://127.0.0.1:"+server.getAddress().getPort();
            for(var name:List.of("auth","ride","rental","gps","websocket","chat","ai","routing","media","notification","event"))
                env.setProperty("admin.health."+name+"-service",origin+"/up");
            env.setProperty("admin.health.ride-service",origin+"/down");
            env.setProperty("admin.health.gps-service",origin+"/missing");
            env.setProperty("admin.health.chat-service",origin+"/slow");
            var status=new AdminAnalyticsService(null,env).getSystemHealth();
            assertEquals("UP",status.get("auth-service")); assertEquals("DOWN",status.get("ride-service"));
            assertEquals("DEGRADED",status.get("gps-service")); assertEquals("DOWN",status.get("chat-service"));
        } finally { server.stop(0); }
    }
}
