package com.ridersync.rental.service;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Base64;
import java.util.Locale;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Only decoded pixels are retained. Filenames, GPS, EXIF, comments and other input metadata are discarded. */
public record HandoverImage(String contentType, byte[] bytes) {
    public static final int MAX_BYTES=1024*1024;
    public static HandoverImage fromBase64(String data) {
        if(data==null || data.isEmpty()) throw invalid();
        if(data.length()>4*((MAX_BYTES+2)/3)) throw tooLarge();
        try {
            byte[] original;
            try {original=Base64.getDecoder().decode(data);}
            catch(IllegalArgumentException bad) {throw invalid();}
            if(original.length>MAX_BYTES) throw tooLarge();
            try(var input=new MemoryCacheImageInputStream(new ByteArrayInputStream(original))) {
                var readers=ImageIO.getImageReaders(input);
                if(!readers.hasNext()) throw invalid();
                var reader=readers.next();
                try {
                    String format=reader.getFormatName().toLowerCase(Locale.ROOT);
                    if(!format.equals("jpeg") && !format.equals("png")) throw invalid();
                    reader.setInput(input,true,true);
                    int width=reader.getWidth(0),height=reader.getHeight(0);
                    if(width<=0 || height<=0 || width>2048 || height>2048) throw tooLarge();
                    var decoded=reader.read(0);
                    var pixels=new BufferedImage(width,height,format.equals("jpeg")?BufferedImage.TYPE_INT_RGB:BufferedImage.TYPE_INT_ARGB);
                    var graphics=pixels.createGraphics();
                    try {graphics.drawImage(decoded,0,0,null);}
                    finally {graphics.dispose();decoded.flush();}
                    var output=new ByteArrayOutputStream();
                    try(var stream=new MemoryCacheImageOutputStream(output)) {
                        if(!ImageIO.write(pixels,format,stream)) throw invalid();
                    } finally {pixels.flush();}
                    if(output.size()>MAX_BYTES) throw tooLarge();
                    return new HandoverImage("image/"+format,output.toByteArray());
                } finally {reader.dispose();}
            }
        } catch(IOException | IndexOutOfBoundsException e) {throw invalid();}
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"Choose a readable JPEG or PNG photo.");
    }
    static ResponseStatusException tooLarge() {
        return new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"Resize the photo to at most 2048 × 2048 pixels and 1 MiB.");
    }
}
