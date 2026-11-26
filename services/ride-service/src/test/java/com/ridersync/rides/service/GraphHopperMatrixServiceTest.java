package com.ridersync.rides.service;

import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Waypoint;
import java.util.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class GraphHopperMatrixServiceTest {
    @ParameterizedTest @ValueSource(ints={5,15,25})
    void batchReadSkipsAllWarmUpstreamCallsAndResolvesOnlyMissingDirectedEdges(int count) {
        var router=mock(GraphHopperClient.class);
        var redis=mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked") ValueOperations<String,String> values=mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(values);
        var points=new ArrayList<Waypoint>();
        for(int i=0;i<count;i++) {
            var w=new Waypoint(); w.setLatitude((double)i); w.setLongitude(76.0); points.add(w);
        }
        var warm=new ArrayList<>(Collections.nCopies(count*(count-1),"1500"));
        var partial=new ArrayList<>(warm); partial.set(0,null);
        when(values.multiGet(anyCollection())).thenReturn(warm).thenReturn(partial);
        when(router.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(2.0,1.0));
        var matrix=new GraphHopperMatrixService(router,redis);
        try {
            assertEquals(1500,matrix.getDistanceMatrix(points)[0][1]);
            verify(router,never()).calculateRoute(anyList());
            var result=matrix.getDistanceMatrix(points);
            assertEquals(2000,result[0][1]); assertEquals(1500,result[1][0]);
            verify(router,times(1)).calculateRoute(anyList());
            verify(values,times(2)).multiGet(argThat(keys->keys.size()==count*(count-1)));
        } finally { matrix.close(); }
    }
}
