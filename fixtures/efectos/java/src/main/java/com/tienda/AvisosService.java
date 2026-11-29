package com.tienda;

import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

@Service
public class AvisosService {
    private final JavaMailSender mailSender;
    private final S3Client s3;
    private final RestTemplate http = new RestTemplate();

    public AvisosService(JavaMailSender mailSender, S3Client s3) {
        this.mailSender = mailSender;
        this.s3 = s3;
    }

    public void avisar(String para, String texto) {
        SimpleMailMessage msg = new SimpleMailMessage();
        msg.setTo(para);
        msg.setText(texto);
        mailSender.send(msg);
    }

    public void guardar(String clave, String cuerpo) {
        s3.putObject(PutObjectRequest.builder().bucket(System.getenv("COMPROBANTES_BUCKET")).key(clave).build(), RequestBody.fromString(cuerpo));
    }

    public String cotizar() {
        return http.getForObject("https://cotizaciones.bancoejemplo.com/v1/latest", String.class);
    }
}
