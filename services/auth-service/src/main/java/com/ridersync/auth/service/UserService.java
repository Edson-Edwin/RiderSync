package com.ridersync.auth.service;

import com.ridersync.auth.domain.EmergencyContact;
import com.ridersync.auth.domain.Motorcycle;
import com.ridersync.auth.dto.MotorcycleNumber;
import com.ridersync.auth.domain.User;
import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.repository.EmergencyContactRepository;
import com.ridersync.auth.repository.MotorcycleRepository;
import com.ridersync.auth.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
@SuppressWarnings("null")
public class UserService {

    private final UserRepository userRepository;
    private final MotorcycleRepository motorcycleRepository;
    private final EmergencyContactRepository emergencyContactRepository;
    private final PasswordEncoder passwordEncoder;
    private final AuthService authService;
    private final com.ridersync.auth.repository.OutboxEventRepository outbox;
    private final com.fasterxml.jackson.databind.ObjectMapper json;
    private final AccountSecurityService security;
    private final PlatformAccountDeletion deletion;

    public UserService(UserRepository userRepository, MotorcycleRepository motorcycleRepository, EmergencyContactRepository emergencyContactRepository, PasswordEncoder passwordEncoder, AuthService authService,
            com.ridersync.auth.repository.OutboxEventRepository outbox, com.fasterxml.jackson.databind.ObjectMapper json, AccountSecurityService security, PlatformAccountDeletion deletion) {
        this.userRepository = userRepository;
        this.motorcycleRepository = motorcycleRepository;
        this.emergencyContactRepository = emergencyContactRepository;
        this.passwordEncoder = passwordEncoder;
        this.authService = authService;
        this.outbox = outbox;
        this.json = json;
        this.security = security;
        this.deletion = deletion;
    }

    @Transactional(readOnly = true)
    public AuthDto.UserResponse getUserProfile(UUID userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        return authService.mapToUserResponse(user);
    }

    @Transactional(readOnly = true)
    public AuthDto.UserResponse getUserByEmail(String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found with email: " + email));
        return authService.mapToUserResponse(user);
    }

    @Transactional(readOnly = true)
    public List<AuthDto.UserResponse> getUsersBatch(List<UUID> ids) {
        return userRepository.findAllById(ids).stream()
                .map(authService::mapToUserResponse)
                .collect(Collectors.toList());
    }

    @Transactional
    public AuthDto.UserResponse updateUserProfile(UUID userId, AuthDto.UpdateUserRequest request) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        String fullName = PersonName.changed(request.getFullName(), user.getFullName());
        if (request.getAvatarUrl() != null && !request.getAvatarUrl().isBlank()) {
            try {
                var uri = java.net.URI.create(request.getAvatarUrl());
                if (!("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme())) || uri.getHost() == null) throw new IllegalArgumentException();
            } catch (IllegalArgumentException invalid) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Avatar must be an HTTP or HTTPS URL"); }
        }
        user.updateProfile(
                fullName,
                null,
                request.getAvatarUrl(),
                request.getNationality(),
                request.getBloodGroup(),
                request.getGender(),
                request.getDateOfBirth(),
                request.getAddress()
        );

        if (request.isPhoneNumberSupplied()) user.setPhoneNumber(PhoneNumbers.optional(request.getPhoneNumber()));
        if (request.isDateOfBirthSupplied()) user.setDateOfBirth(request.getDateOfBirth());
        user = userRepository.save(user);
        return authService.mapToUserResponse(user);
    }

    @Transactional
    public void changePassword(UUID userId, AuthDto.ChangePasswordRequest request) {
        User user = userRepository.findForUpdate(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (!passwordEncoder.matches(request.getCurrentPassword(), user.getHashedPassword())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Incorrect current password");
        }

        PasswordPolicy.validate(request.getNewPassword());
        if (request.getNewPassword().equals(request.getCurrentPassword())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a different new password");
        user.changePassword(passwordEncoder.encode(request.getNewPassword()));
        userRepository.save(user);
        authService.revokeRefreshSessions(userId);
    }

    @Transactional(readOnly = true)
    public List<AuthDto.MotorcycleResponse> getUserMotorcycles(UUID userId) {
        return motorcycleRepository.findByUserId(userId).stream()
                .map(this::mapToMotorcycleResponse)
                .collect(Collectors.toList());
    }

    @Transactional
    public AuthDto.MotorcycleResponse addMotorcycle(UUID userId, AuthDto.MotorcycleRequest request) {
        Integer year = request.getYear();
        Integer engineCc = request.getDisplacementCc();
        if (Boolean.TRUE.equals(request.getIsPrimary())) {
            unsetPrimaryMotorcycles(userId);
        }

        Motorcycle motorcycle = Motorcycle.builder()
                .userId(userId)
                .make(request.getMake())
                .model(request.getModel())
                .year(year)
                .licensePlate(request.getLicensePlate())
                .color(request.getColor())
                .displacementCc(engineCc)
                .isPrimary(Boolean.TRUE.equals(request.getIsPrimary()))
                .ownerName(request.getOwnerName())
                .build();

        motorcycle = motorcycleRepository.save(motorcycle);
        return mapToMotorcycleResponse(motorcycle);
    }

    @Transactional
    public AuthDto.MotorcycleResponse updateMotorcycle(UUID userId, UUID motorcycleId, AuthDto.MotorcycleRequest request) {
        Motorcycle motorcycle = motorcycleRepository.findByIdAndUserId(motorcycleId, userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Motorcycle not found"));

        Integer year = request.getYear();
        Integer engineCc = request.getDisplacementCc();
        if (Boolean.TRUE.equals(request.getIsPrimary())) {
            unsetPrimaryMotorcycles(userId);
        }

        motorcycle.setMake(request.getMake());
        motorcycle.setModel(request.getModel());
        if (request.isYearSupplied()) motorcycle.setYear(year);
        if (request.isLicensePlateSupplied()) motorcycle.setLicensePlate(request.getLicensePlate());
        if (request.isColorSupplied()) motorcycle.setColor(request.getColor());
        if (request.isDisplacementCcSupplied()) motorcycle.setDisplacementCc(engineCc);
        if (request.getIsPrimary() != null) motorcycle.setIsPrimary(request.getIsPrimary());
        if (request.isOwnerNameSupplied()) motorcycle.setOwnerName(request.getOwnerName());

        motorcycle = motorcycleRepository.save(motorcycle);
        return mapToMotorcycleResponse(motorcycle);
    }

    @Transactional
    public void deleteMotorcycle(UUID userId, UUID motorcycleId) {
        Motorcycle motorcycle = motorcycleRepository.findByIdAndUserId(motorcycleId, userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Motorcycle not found"));
        motorcycleRepository.delete(motorcycle);
    }

    private void unsetPrimaryMotorcycles(UUID userId) {
        List<Motorcycle> primaries = motorcycleRepository.findByUserIdAndIsPrimaryTrue(userId);
        for (Motorcycle m : primaries) {
            m.setIsPrimary(false);
            motorcycleRepository.save(m);
        }
    }

    private AuthDto.MotorcycleResponse mapToMotorcycleResponse(Motorcycle m) {
        return AuthDto.MotorcycleResponse.builder()
                .id(m.getId())
                .userId(m.getUserId())
                .make(m.getMake())
                .model(m.getModel())
                .year(MotorcycleNumber.YEAR.displayValue(m.getYear()))
                .licensePlate(m.getLicensePlate())
                .color(m.getColor())
                .displacementCc(MotorcycleNumber.ENGINE_CC.displayValue(m.getDisplacementCc()))
                .isPrimary(m.getIsPrimary())
                .ownerName(m.getOwnerName())
                .build();
    }

    @Transactional(readOnly = true)
    public List<AuthDto.UserResponse> getAllUsers(int page,int size,UUID after) {
        if(page<0 || size<1 || size>200 || after!=null && page!=0) throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.BAD_REQUEST,"Page must be nonnegative and size between 1 and 200.");
        var window=org.springframework.data.domain.PageRequest.of(page,size,org.springframework.data.domain.Sort.by("id"));
        return (after==null ? userRepository.findAllBy(window) : userRepository.findByIdGreaterThan(after,window)).stream()
                .map(authService::mapToUserResponse)
                .collect(Collectors.toList());
    }

    @Transactional
    public AuthDto.UserResponse adminCreateUser(AuthDto.AdminCreateUserRequest request) {
        if (userRepository.existsByEmail(request.getEmail())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Email already exists");
        }

        User user = User.builder()
                .email(request.getEmail())
                .hashedPassword(passwordEncoder.encode(request.getPassword()))
                .fullName(PersonName.optional(request.getFullName()))
                .role(request.getRole() != null ? request.getRole() : "ROLE_USER")
                .isActive(true)
                .isVerified(true) // Admins can create pre-verified users
                .build();

        user = userRepository.save(user);
        return authService.mapToUserResponse(user);
    }

    @Transactional
    public AuthDto.UserResponse adminUpdateUser(UUID userId, AuthDto.AdminUpdateUserRequest request) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        user.updateProfile(PersonName.changed(request.getFullName(), user.getFullName()),
                null, null, null, null, null, null, null);
        if (request.isPhoneNumberSupplied()) user.setPhoneNumber(PhoneNumbers.optional(request.getPhoneNumber()));
        
        if (request.getIsActive() != null) {
            if (request.getIsActive()) {
                user.enableAccount();
            } else {
                user.disableAccount();
            }
        }
        
        if (request.getRole() != null) {
            user.updateRole(request.getRole());
        }

        user = userRepository.save(user);
        return authService.mapToUserResponse(user);
    }

    @Transactional
    public void adminDeleteUser(UUID userId, UUID administratorId) {
        User user = userRepository.findForUpdate(userId).orElse(null);
        if (user == null) {
            if (deletion.completed(userId)) return;
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found");
        }
        deletion.clean(user);
        outbox.save(new com.ridersync.auth.domain.OutboxEvent("account.deleted", json.createObjectNode()
                .put("email", user.getEmail()).put("userId", userId.toString())
                .put("deletedBy", "ADMIN").put("time", java.time.Instant.now().toString()).toString()));
        security.audit(administratorId, "ADMIN_ACCOUNT_DELETED", userId.toString(), "Account deleted; notification queued");
        userRepository.delete(user);
        userRepository.flush();
    }

    @Transactional(readOnly = true)
    public List<AuthDto.EmergencyContactResponse> getUserEmergencyContacts(UUID userId) {
        return emergencyContactRepository.findByUserId(userId).stream()
                .map(this::mapToEmergencyContactResponse)
                .collect(Collectors.toList());
    }

    @Transactional
    public AuthDto.EmergencyContactResponse addEmergencyContact(UUID userId, AuthDto.EmergencyContactRequest request) {
        String phone = contactPhone(userId, null, request.getPhoneNumber());
        EmergencyContact contact = EmergencyContact.builder()
                .userId(userId)
                .name(request.getName())
                .relationship(request.getRelationship())
                .phoneNumber(phone)
                .build();

        contact = emergencyContactRepository.save(contact);
        return mapToEmergencyContactResponse(contact);
    }

    @Transactional
    public AuthDto.EmergencyContactResponse updateEmergencyContact(UUID userId, UUID contactId, AuthDto.EmergencyContactRequest request) {
        String phone = contactPhone(userId, contactId, request.getPhoneNumber());
        EmergencyContact contact = emergencyContactRepository.findByIdAndUserId(contactId, userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Emergency contact not found"));

        contact.setName(request.getName());
        contact.setRelationship(request.getRelationship());
        contact.setPhoneNumber(phone);

        contact = emergencyContactRepository.save(contact);
        return mapToEmergencyContactResponse(contact);
    }

    @Transactional
    public void deleteEmergencyContact(UUID userId, UUID contactId) {
        EmergencyContact contact = emergencyContactRepository.findByIdAndUserId(contactId, userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Emergency contact not found"));
        emergencyContactRepository.delete(contact);
    }

    private String contactPhone(UUID userId, UUID contactId, String input) {
        String phone = PhoneNumbers.required(input);
        // Serialize this rider's writes even when their contact list is still empty.
        userRepository.findForUpdate(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        boolean duplicate = emergencyContactRepository.findByUserId(userId).stream()
                .anyMatch(other -> !other.getId().equals(contactId)
                        && phone.equals(PhoneNumbers.canonical(other.getPhoneNumber())));
        if (duplicate) throw new ResponseStatusException(HttpStatus.CONFLICT,
                "phone_number: This number is already saved in your safety contacts.");
        return phone;
    }

    private AuthDto.EmergencyContactResponse mapToEmergencyContactResponse(EmergencyContact c) {
        return AuthDto.EmergencyContactResponse.builder()
                .id(c.getId())
                .userId(c.getUserId())
                .name(c.getName())
                .relationship(c.getRelationship())
                .phoneNumber(c.getPhoneNumber())
                .build();
    }
}
