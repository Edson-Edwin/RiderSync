package com.ridersync.auth.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import java.util.UUID;

public class AuthDto {

    public static class RegisterRequest {
        @NotBlank @Email
        private String email;
        @NotBlank
        private String password;
        private String fullName;
        private String phoneNumber;

        public RegisterRequest() {}

        public RegisterRequest(String email, String password, String fullName, String phoneNumber) {
            this.email = email;
            this.password = password;
            this.fullName = fullName;
            this.phoneNumber = phoneNumber;
        }

        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }

        public String getPassword() { return password; }
        public void setPassword(String password) { this.password = password; }

        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }

        public String getPhoneNumber() { return phoneNumber; }
        public void setPhoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; }
    }

    public static class LoginRequest {
        @NotBlank @Email
        private String email;
        @NotBlank
        private String password;

        public LoginRequest() {}

        public LoginRequest(String email, String password) {
            this.email = email;
            this.password = password;
        }

        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }

        public String getPassword() { return password; }
        public void setPassword(String password) { this.password = password; }
    }

    public static class AuthResponse {
        private String accessToken;
        private String refreshToken;
        private String tokenType;
        private UserResponse user;

        public AuthResponse() {}

        public AuthResponse(String accessToken, String refreshToken, String tokenType, UserResponse user) {
            this.accessToken = accessToken;
            this.refreshToken = refreshToken;
            this.tokenType = tokenType;
            this.user = user;
        }

        public static AuthResponseBuilder builder() { return new AuthResponseBuilder(); }

        public String getAccessToken() { return accessToken; }
        public void setAccessToken(String accessToken) { this.accessToken = accessToken; }

        public String getTokenType() { return tokenType; }
        public void setTokenType(String tokenType) { this.tokenType = tokenType; }

        public String getRefreshToken() { return refreshToken; }
        public void setRefreshToken(String refreshToken) { this.refreshToken = refreshToken; }

        public UserResponse getUser() { return user; }
        public void setUser(UserResponse user) { this.user = user; }

        public static class AuthResponseBuilder {
            private String accessToken;
            private String refreshToken;
            private String tokenType;
            private UserResponse user;

            public AuthResponseBuilder accessToken(String accessToken) { this.accessToken = accessToken; return this; }
            public AuthResponseBuilder refreshToken(String refreshToken) { this.refreshToken = refreshToken; return this; }
            public AuthResponseBuilder tokenType(String tokenType) { this.tokenType = tokenType; return this; }
            public AuthResponseBuilder user(UserResponse user) { this.user = user; return this; }

            public AuthResponse build() { return new AuthResponse(accessToken, refreshToken, tokenType, user); }
        }
    }

    public static class UserResponse {
        private UUID id;
        private String email;
        private String fullName;
        private String phoneNumber;
        private String avatarUrl;
        private Boolean isActive;
        private Boolean isVerified;
        private String role;

        public UserResponse() {}

        public UserResponse(UUID id, String email, String fullName, String phoneNumber, String avatarUrl, Boolean isActive, Boolean isVerified, String role) {
            this.id = id;
            this.email = email;
            this.fullName = fullName;
            this.phoneNumber = phoneNumber;
            this.avatarUrl = avatarUrl;
            this.isActive = isActive;
            this.isVerified = isVerified;
            this.role = role;
        }

        public static UserResponseBuilder builder() { return new UserResponseBuilder(); }

        public UUID getId() { return id; }
        public void setId(UUID id) { this.id = id; }

        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }

        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }

        public String getPhoneNumber() { return phoneNumber; }
        public void setPhoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; }

        public String getAvatarUrl() { return avatarUrl; }
        public void setAvatarUrl(String avatarUrl) { this.avatarUrl = avatarUrl; }

        public Boolean getIsActive() { return isActive; }
        public void setIsActive(Boolean isActive) { this.isActive = isActive; }

        public Boolean getIsVerified() { return isVerified; }
        public void setIsVerified(Boolean isVerified) { this.isVerified = isVerified; }

        public String getRole() { return role; }
        public void setRole(String role) { this.role = role; }

        public static class UserResponseBuilder {
            private UUID id;
            private String email;
            private String fullName;
            private String phoneNumber;
            private String avatarUrl;
            private Boolean isActive;
            private Boolean isVerified;
            private String role;

            public UserResponseBuilder id(UUID id) { this.id = id; return this; }
            public UserResponseBuilder email(String email) { this.email = email; return this; }
            public UserResponseBuilder fullName(String fullName) { this.fullName = fullName; return this; }
            public UserResponseBuilder phoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; return this; }
            public UserResponseBuilder avatarUrl(String avatarUrl) { this.avatarUrl = avatarUrl; return this; }
            public UserResponseBuilder isActive(Boolean isActive) { this.isActive = isActive; return this; }
            public UserResponseBuilder isVerified(Boolean isVerified) { this.isVerified = isVerified; return this; }
            public UserResponseBuilder role(String role) { this.role = role; return this; }

            public UserResponse build() { return new UserResponse(id, email, fullName, phoneNumber, avatarUrl, isActive, isVerified, role); }
        }
    }

    public static class UpdateUserRequest {
        private String fullName;
        private String phoneNumber;
        private String avatarUrl;

        public UpdateUserRequest() {}

        public UpdateUserRequest(String fullName, String phoneNumber, String avatarUrl) {
            this.fullName = fullName;
            this.phoneNumber = phoneNumber;
            this.avatarUrl = avatarUrl;
        }

        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }

        public String getPhoneNumber() { return phoneNumber; }
        public void setPhoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; }

        public String getAvatarUrl() { return avatarUrl; }
        public void setAvatarUrl(String avatarUrl) { this.avatarUrl = avatarUrl; }
    }

    public static class AdminCreateUserRequest {
        @NotBlank @Email
        private String email;
        @NotBlank
        private String password;
        private String fullName;
        private String role;

        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }
        public String getPassword() { return password; }
        public void setPassword(String password) { this.password = password; }
        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }
        public String getRole() { return role; }
        public void setRole(String role) { this.role = role; }
    }

    public static class AdminUpdateUserRequest {
        private String fullName;
        private String phoneNumber;
        private Boolean isActive;
        private String role;

        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }
        public String getPhoneNumber() { return phoneNumber; }
        public void setPhoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; }
        public Boolean getIsActive() { return isActive; }
        public void setIsActive(Boolean isActive) { this.isActive = isActive; }
        public String getRole() { return role; }
        public void setRole(String role) { this.role = role; }
    }

    public static class ChangePasswordRequest {
        @NotBlank
        private String currentPassword;
        @NotBlank
        private String newPassword;

        public ChangePasswordRequest() {}

        public ChangePasswordRequest(String currentPassword, String newPassword) {
            this.currentPassword = currentPassword;
            this.newPassword = newPassword;
        }

        public String getCurrentPassword() { return currentPassword; }
        public void setCurrentPassword(String currentPassword) { this.currentPassword = currentPassword; }

        public String getNewPassword() { return newPassword; }
        public void setNewPassword(String newPassword) { this.newPassword = newPassword; }
    }

    public static class MotorcycleRequest {
        @NotBlank
        private String make;
        @NotBlank
        private String model;
        @NotNull
        private Integer year;
        private String licensePlate;
        private String color;
        private Integer displacementCc;
        private Boolean isPrimary;

        public MotorcycleRequest() {}

        public MotorcycleRequest(String make, String model, Integer year, String licensePlate, String color, Integer displacementCc, Boolean isPrimary) {
            this.make = make;
            this.model = model;
            this.year = year;
            this.licensePlate = licensePlate;
            this.color = color;
            this.displacementCc = displacementCc;
            this.isPrimary = isPrimary;
        }

        public String getMake() { return make; }
        public void setMake(String make) { this.make = make; }

        public String getModel() { return model; }
        public void setModel(String model) { this.model = model; }

        public Integer getYear() { return year; }
        public void setYear(Integer year) { this.year = year; }

        public String getLicensePlate() { return licensePlate; }
        public void setLicensePlate(String licensePlate) { this.licensePlate = licensePlate; }

        public String getColor() { return color; }
        public void setColor(String color) { this.color = color; }

        public Integer getDisplacementCc() { return displacementCc; }
        public void setDisplacementCc(Integer displacementCc) { this.displacementCc = displacementCc; }

        public Boolean getIsPrimary() { return isPrimary; }
        public void setIsPrimary(Boolean isPrimary) { this.isPrimary = isPrimary; }
    }

    public static class MotorcycleResponse {
        private UUID id;
        private UUID userId;
        private String make;
        private String model;
        private Integer year;
        private String licensePlate;
        private String color;
        private Integer displacementCc;
        private Boolean isPrimary;

        public MotorcycleResponse() {}

        public MotorcycleResponse(UUID id, UUID userId, String make, String model, Integer year, String licensePlate, String color, Integer displacementCc, Boolean isPrimary) {
            this.id = id;
            this.userId = userId;
            this.make = make;
            this.model = model;
            this.year = year;
            this.licensePlate = licensePlate;
            this.color = color;
            this.displacementCc = displacementCc;
            this.isPrimary = isPrimary;
        }

        public static MotorcycleResponseBuilder builder() { return new MotorcycleResponseBuilder(); }

        public UUID getId() { return id; }
        public void setId(UUID id) { this.id = id; }

        public UUID getUserId() { return userId; }
        public void setUserId(UUID userId) { this.userId = userId; }

        public String getMake() { return make; }
        public void setMake(String make) { this.make = make; }

        public String getModel() { return model; }
        public void setModel(String model) { this.model = model; }

        public Integer getYear() { return year; }
        public void setYear(Integer year) { this.year = year; }

        public String getLicensePlate() { return licensePlate; }
        public void setLicensePlate(String licensePlate) { this.licensePlate = licensePlate; }

        public String getColor() { return color; }
        public void setColor(String color) { this.color = color; }

        public Integer getDisplacementCc() { return displacementCc; }
        public void setDisplacementCc(Integer displacementCc) { this.displacementCc = displacementCc; }

        public Boolean getIsPrimary() { return isPrimary; }
        public void setIsPrimary(Boolean isPrimary) { this.isPrimary = isPrimary; }

        public static class MotorcycleResponseBuilder {
            private UUID id;
            private UUID userId;
            private String make;
            private String model;
            private Integer year;
            private String licensePlate;
            private String color;
            private Integer displacementCc;
            private Boolean isPrimary;

            public MotorcycleResponseBuilder id(UUID id) { this.id = id; return this; }
            public MotorcycleResponseBuilder userId(UUID userId) { this.userId = userId; return this; }
            public MotorcycleResponseBuilder make(String make) { this.make = make; return this; }
            public MotorcycleResponseBuilder model(String model) { this.model = model; return this; }
            public MotorcycleResponseBuilder year(Integer year) { this.year = year; return this; }
            public MotorcycleResponseBuilder licensePlate(String licensePlate) { this.licensePlate = licensePlate; return this; }
            public MotorcycleResponseBuilder color(String color) { this.color = color; return this; }
            public MotorcycleResponseBuilder displacementCc(Integer displacementCc) { this.displacementCc = displacementCc; return this; }
            public MotorcycleResponseBuilder isPrimary(Boolean isPrimary) { this.isPrimary = isPrimary; return this; }

            public MotorcycleResponse build() {
                return new MotorcycleResponse(id, userId, make, model, year, licensePlate, color, displacementCc, isPrimary);
            }
        }
    }

    public static class EmergencyContactRequest {
        @NotBlank
        private String name;
        private String relationship;
        @NotBlank
        private String phoneNumber;

        public EmergencyContactRequest() {}

        public EmergencyContactRequest(String name, String relationship, String phoneNumber) {
            this.name = name;
            this.relationship = relationship;
            this.phoneNumber = phoneNumber;
        }

        public String getName() { return name; }
        public void setName(String name) { this.name = name; }

        public String getRelationship() { return relationship; }
        public void setRelationship(String relationship) { this.relationship = relationship; }

        public String getPhoneNumber() { return phoneNumber; }
        public void setPhoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; }
    }

    public static class EmergencyContactResponse {
        private UUID id;
        private UUID userId;
        private String name;
        private String relationship;
        private String phoneNumber;

        public EmergencyContactResponse() {}

        public EmergencyContactResponse(UUID id, UUID userId, String name, String relationship, String phoneNumber) {
            this.id = id;
            this.userId = userId;
            this.name = name;
            this.relationship = relationship;
            this.phoneNumber = phoneNumber;
        }

        public static EmergencyContactResponseBuilder builder() { return new EmergencyContactResponseBuilder(); }

        public UUID getId() { return id; }
        public void setId(UUID id) { this.id = id; }

        public UUID getUserId() { return userId; }
        public void setUserId(UUID userId) { this.userId = userId; }

        public String getName() { return name; }
        public void setName(String name) { this.name = name; }

        public String getRelationship() { return relationship; }
        public void setRelationship(String relationship) { this.relationship = relationship; }

        public String getPhoneNumber() { return phoneNumber; }
        public void setPhoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; }

        public static class EmergencyContactResponseBuilder {
            private UUID id;
            private UUID userId;
            private String name;
            private String relationship;
            private String phoneNumber;

            public EmergencyContactResponseBuilder id(UUID id) { this.id = id; return this; }
            public EmergencyContactResponseBuilder userId(UUID userId) { this.userId = userId; return this; }
            public EmergencyContactResponseBuilder name(String name) { this.name = name; return this; }
            public EmergencyContactResponseBuilder relationship(String relationship) { this.relationship = relationship; return this; }
            public EmergencyContactResponseBuilder phoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; return this; }

            public EmergencyContactResponse build() {
                return new EmergencyContactResponse(id, userId, name, relationship, phoneNumber);
            }
        }
    }

    public static class PasswordResetRequest {
        @NotBlank @Email
        private String email;

        public PasswordResetRequest() {}

        public PasswordResetRequest(String email) {
            this.email = email;
        }

        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }
    }

    public static class PasswordResetConfirm {
        @NotBlank
        private String token;
        @NotBlank
        private String newPassword;

        public PasswordResetConfirm() {}

        public PasswordResetConfirm(String token, String newPassword) {
            this.token = token;
            this.newPassword = newPassword;
        }

        public String getToken() { return token; }
        public void setToken(String token) { this.token = token; }

        public String getNewPassword() { return newPassword; }
        public void setNewPassword(String newPassword) { this.newPassword = newPassword; }
    }

    public static class TokenResponse {
        private String access_token;
        private String token_type;

        public TokenResponse() {}

        public TokenResponse(String access_token, String token_type) {
            this.access_token = access_token;
            this.token_type = token_type;
        }

        public static TokenResponseBuilder builder() { return new TokenResponseBuilder(); }

        public String getAccess_token() { return access_token; }
        public void setAccess_token(String access_token) { this.access_token = access_token; }

        public String getToken_type() { return token_type; }
        public void setToken_type(String token_type) { this.token_type = token_type; }

        public static class TokenResponseBuilder {
            private String access_token;
            private String token_type;

            public TokenResponseBuilder access_token(String access_token) { this.access_token = access_token; return this; }
            public TokenResponseBuilder token_type(String token_type) { this.token_type = token_type; return this; }

            public TokenResponse build() { return new TokenResponse(access_token, token_type); }
        }
    }

    public static class RefreshTokenRequest {
        @NotBlank
        private String refreshToken;
        
        public RefreshTokenRequest() {}
        public RefreshTokenRequest(String refreshToken) { this.refreshToken = refreshToken; }
        public String getRefreshToken() { return refreshToken; }
        public void setRefreshToken(String refreshToken) { this.refreshToken = refreshToken; }
    }

    public static class VerifyOtpRequest {
        @NotBlank @Email
        private String email;
        @NotBlank
        private String otp;

        public VerifyOtpRequest() {}
        public VerifyOtpRequest(String email, String otp) {
            this.email = email;
            this.otp = otp;
        }

        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }
        public String getOtp() { return otp; }
        public void setOtp(String otp) { this.otp = otp; }
    }

    public static class ResendOtpRequest {
        @NotBlank @Email
        private String email;

        public ResendOtpRequest() {}
        public ResendOtpRequest(String email) { this.email = email; }
        public String getEmail() { return email; }
        public void setEmail(String email) { this.email = email; }
    }

    public static class MessageResponse {
        private String message;
        public MessageResponse() {}
        public MessageResponse(String message) { this.message = message; }
        public String getMessage() { return message; }
        public void setMessage(String message) { this.message = message; }
    }
}
