package com.shop;

import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

@Service
public class NoticesService {
    private final JavaMailSender mailSender;
    private final S3Client s3;
    private final RestTemplate http = new RestTemplate();

    public NoticesService(JavaMailSender mailSender, S3Client s3) {
        this.mailSender = mailSender;
        this.s3 = s3;
    }

    public void notify(String para, String text) {
        SimpleMailMessage msg = new SimpleMailMessage();
        msg.setTo(para);
        msg.setText(text);
        mailSender.send(msg);
    }

    public void save(String key, String body) {
        s3.putObject(PutObjectRequest.builder().bucket(System.getenv("RECEIPTS_BUCKET")).key(key).build(), RequestBody.fromString(body));
    }

    public String quote() {
        return http.getForObject("https://quotes.bancoejemplo.com/v1/latest", String.class);
    }
}
